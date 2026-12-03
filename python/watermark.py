"""Tự động tìm và xóa watermark ngôi sao bán trong suốt (kiểu Gemini / Veo) khỏi video.

Kết hợp hai bước để vừa sạch hoàn toàn trên nền trơn vừa giữ nét chữ phía dưới logo:
1. Căn vị trí ngôi sao ở mức sub-pixel, khôi phục nền gốc bằng Reverse Alpha Blending với
   độ mờ từng pixel học từ chính video.
2. Khung có nền quanh logo phẳng: nội suy điều hòa (Laplace) toàn vùng mask để xóa dứt điểm;
   khung có chữ hoặc cạnh sắc đi qua giữ lớp đã tách để không méo nét.
"""

import base64
import functools
import json
import os
import shutil
import subprocess
import zlib

import imageio_ffmpeg
import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, shift, sobel, uniform_filter
from scipy.signal import fftconvolve
from scipy.sparse import lil_matrix
from scipy.sparse.linalg import factorized


def ffmpeg_bin() -> str:
    """ffmpeg theo thứ tự: biến IMAGEIO_FFMPEG_EXE, ffmpeg trên PATH, bản đi kèm imageio-ffmpeg."""
    configured = os.environ.get("IMAGEIO_FFMPEG_EXE")
    if configured:
        return os.path.expanduser(os.path.expandvars(configured))
    return shutil.which("ffmpeg") or imageio_ffmpeg.get_ffmpeg_exe()


# Mẫu ngôi sao 4 cánh chuẩn (49x49, 0..255) trích từ video mẫu.
_STAR49_B64 = (
    "eNqlVjtLK0EUzo9QNzFmE836CEIKEUWwEEGbgBcsLLay0V5ELJXYq5WQSivBLljYiRaCiF2Q+EK5oCRR"
    "dzPvzZoHuTNRlhRy2XPv2Z3ZnZ3vm3Nmzs45Ewj8KGO/xgIQ0VevV3UIYWT/9/4IhGBekksTgA+ln9BT"
    "OuSfMJ79sD6y477x4eVbiujtctgvYSJj2dy2MhM+8d1LV5wSyq+Wuv0RpvdebFqm9svetC98ZO3m1cby"
    "er1Zi/ghzJ1bRRuXsV20zud8uGDmsIAthDFGFi4czvzgDK2rrdE5eZQvELuMECrbpJA/muxs6+3S1JqE"
    "tbZP0c3HN5sgogQR++1xM9o+dlium66HvEGCoxu5Eiuzb4J8K+U2RoOe+pCuB2JGNKgIqhip7VwRCcxw"
    "iyCfAhVz2ynju78zGDVivYbumbRwcE8QZZQx5tWI3B8seCbpRm9fPKJ1tPQNLx4/vCPcglKqbkXA6P3h"
    "eHG4ZXWHFon3xQ29Ry6dFpndvSgizLhCS3taRXI4w6h4sTsbkXaEenQjPjAY12OxZGole0c4c7gUhSVf"
    "lWo6jJO77EoqGYvp8cGB/qFEcsrcOnl2nU/hOJwJTjwC4YJxxxGfjvt8smVOJRND/Ynk/PrOaUm4NdcV"
    "SoHkeASJVl+EK3tF6XRnfT6ZMDNn+YLTrDcatYociwshZ8GU14h8qqbUW6k1GvWmU8ifZcw0FlW33pRS"
    "r7oVyVAKKKWYqrkzLvEVt/oFcKsCp8EawHMArxLYD2BPg/8l8N8K3g/gHQff0+CoAY9L/xn5/iG2gqM3"
    "PD+AMxA8x4GzKDxPg08C8LMG+DTzl/PSH4UGGa4="
)
_STAR49 = (
    np.frombuffer(zlib.decompress(base64.b64decode(_STAR49_B64)), dtype=np.uint8)
    .reshape(49, 49)
    .astype(np.float32)
    / 255.0
)
_MIN_SCORE = 0.50


def probe_video(path: str) -> tuple[int, int, str, float]:
    """Trả về (width, height, fps_str, duration) của stream video đầu tiên."""
    out = subprocess.run(
        [
            "ffprobe", "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream=width,height,r_frame_rate,duration:format=duration",
            "-of", "json", path,
        ],
        capture_output=True, text=True, check=True,
    ).stdout
    data = json.loads(out)
    stream = (data.get("streams") or [{}])[0]
    fmt = data.get("format") or {}
    width = int(stream.get("width") or 0)
    height = int(stream.get("height") or 0)
    fps = stream.get("r_frame_rate") or "24/1"
    duration = float(stream.get("duration") or fmt.get("duration") or 0.0)
    return width, height, fps, duration


def _star_template(size: int) -> np.ndarray:
    img = Image.fromarray(np.round(_STAR49 * 255).astype(np.uint8))
    return np.asarray(img.resize((size, size), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0


def _ncc_peak(image: np.ndarray, template: np.ndarray) -> tuple[float, int, int]:
    """Normalized cross-correlation bằng FFT; trả về (score, top_x, top_y)."""
    th, tw = template.shape
    ih, iw = image.shape
    if ih < th or iw < tw:
        return 0.0, 0, 0
    t_zero = template - template.mean()
    t_norm = float(np.sqrt(np.sum(t_zero ** 2)))
    if t_norm < 1e-6:
        return 0.0, 0, 0
    ones = np.ones_like(template)
    corr = fftconvolve(image, t_zero[::-1, ::-1], mode="valid")
    win_sum = fftconvolve(image, ones, mode="valid")
    win_sq = fftconvolve(image ** 2, ones, mode="valid")
    n = th * tw
    win_var = np.maximum(win_sq - (win_sum ** 2) / n, (t_norm * 10.0) ** 2)
    score_map = corr / (t_norm * np.sqrt(win_var))
    iy, ix = np.unravel_index(np.argmax(score_map), score_map.shape)
    return float(score_map[iy, ix]), int(ix), int(iy)


def detect_star_watermark(path: str) -> dict | None:
    """Tìm watermark ngôi sao 4 cánh ở góc dưới phải; trả về dict vị trí hoặc None."""
    width, height, fps, duration = probe_video(path)
    if width < 120 or height < 120 or duration <= 0:
        return None

    qx, qy = int(width * 0.65), int(height * 0.75)
    qw, qh = width - qx, height - qy
    sample_fps = min(1.0, 10.0 / max(duration, 0.5))
    cmd = [
        ffmpeg_bin(), "-v", "error", "-i", path,
        "-vf", f"fps={sample_fps:.4f},crop={qw}:{qh}:{qx}:{qy}",
        "-f", "rawvideo", "-pix_fmt", "gray", "-",
    ]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    frame_bytes = qw * qh
    n_frames = len(raw) // frame_bytes
    if n_frames == 0:
        return None
    frames = np.frombuffer(raw[: n_frames * frame_bytes], dtype=np.uint8).reshape(n_frames, qh, qw).astype(np.float32)

    bg_blur = uniform_filter(frames, size=(1, 35, 35))
    static_diff = np.median(frames - bg_blur, axis=0)

    scaled = max(24, round(width * 49 / 720))
    candidates = sorted({
        sz for sz in (scaled, 36, 49, 64, 72, 96)
        if 24 <= sz <= min(qw, qh) - 8
    })
    best = (0.0, 0, 0, scaled)
    for sz in candidates:
        score, ix, iy = _ncc_peak(static_diff, _star_template(sz))
        if score > best[0]:
            best = (score, ix, iy, sz)

    score, ix, iy, sz = best
    if score < _MIN_SCORE:
        return None
    return {
        "x": qx + ix,
        "y": qy + iy,
        "size": sz,
        "score": round(score, 3),
        "width": width,
        "height": height,
        "fps": fps,
    }


def _refine_shape_subpixel(frames: np.ndarray, ox: int, oy: int, sz: int) -> np.ndarray:
    """Căn lại kích thước và độ lệch dưới 1 px để tách đúng biên ngôi sao của từng video."""
    ph, pw = frames.shape[1:3]
    step = max(1, len(frames) // 12)
    gray = frames[::step].mean(3)
    diff = np.median(gray - uniform_filter(gray, size=(1, 35, 35)), axis=0)

    best = (-1.0, 0.0, 0.0, sz)
    sizes = sorted({s for s in (sz - 1, sz, sz + 1) if 20 <= s <= min(pw, ph) - 4})
    for cand_sz in sizes:
        base = np.zeros((ph, pw), dtype=np.float32)
        cx = max(0, min(pw - cand_sz, ox + (sz - cand_sz) // 2))
        cy = max(0, min(ph - cand_sz, oy + (sz - cand_sz) // 2))
        base[cy : cy + cand_sz, cx : cx + cand_sz] = _star_template(cand_sz)
        for dy in np.linspace(-2.0, 2.0, 17):
            for dx in np.linspace(-2.0, 2.0, 17):
                t = shift(base, (dy, dx), order=1, mode="constant", cval=0.0)
                tz = t - t.mean()
                sc = float(np.sum(diff * tz) / (np.sqrt(np.sum(tz ** 2)) + 1e-6))
                if sc > best[0]:
                    best = (sc, dx, dy, cand_sz)

    _, dx, dy, best_sz = best
    base = np.zeros((ph, pw), dtype=np.float32)
    cx = max(0, min(pw - best_sz, ox + (sz - best_sz) // 2))
    cy = max(0, min(ph - best_sz, oy + (sz - best_sz) // 2))
    base[cy : cy + best_sz, cx : cx + best_sz] = _star_template(best_sz)
    return np.clip(shift(base, (dy, dx), order=1, mode="constant", cval=0.0), 0, 1)


def _estimate_alpha(frames: np.ndarray, shape: np.ndarray) -> float:
    core = shape > 0.75
    ring = binary_dilation(shape > 0.05, iterations=4) & (shape == 0)
    ph, pw = shape.shape
    yy, xx = np.mgrid[0:ph, 0:pw]
    vals = []
    stride = max(1, len(frames) // 60)
    for fr in frames[::stride]:
        if fr[ring].std() < 12.0 and fr[core].std() < 10.0:
            A = np.c_[np.ones(ring.sum()), xx[ring], yy[ring]]
            bg = np.zeros_like(fr)
            for c in range(3):
                coef, *_ = np.linalg.lstsq(A, fr[ring, c], rcond=None)
                bg[..., c] = coef[0] + coef[1] * xx + coef[2] * yy
            for c in range(3):
                b = bg[core, c].mean()
                o = fr[core, c].mean()
                if b < 175 and o > b:
                    vals.append((o - b) / (255.0 - b))
    # Dùng phân vị thấp (20%) để tránh nhiễu sáng như hạt tuyết làm đội alpha lên.
    alpha = float(np.percentile(vals, 20)) if vals else 0.25
    return float(np.clip(alpha, 0.12, 0.45))


def _estimate_alpha_map(frames: np.ndarray, bg: np.ndarray, mask: np.ndarray, smooth: np.ndarray) -> np.ndarray | None:
    """Độ mờ từng pixel của logo trắng, bình phương tối thiểu trên các khung nền phẳng (nơi `bg` gần nền thật)."""
    if smooth.sum() < 8:
        return None
    b = bg[smooth]
    d = 255.0 - b
    a = ((frames[smooth] - b) * d).sum((0, 3)) / np.maximum((d * d).sum((0, 3)), 1e-6)
    return np.where(mask, np.clip(a, 0.0, 0.8), 0.0)


def _harmonic_inpaint_batch(patches: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Giải phương trình Laplace đúng cho vùng `mask`, xóa sạch dấu vết trên nền trơn."""
    ys, xs = np.where(mask)
    if len(ys) == 0:
        return patches.copy()
    mh, mw = mask.shape
    idx_map = -np.ones((mh, mw), dtype=np.int32)
    idx_map[ys, xs] = np.arange(len(ys))
    n = len(ys)
    mat = lil_matrix((n, n), dtype=np.float64)
    known = []
    for i, (y, x) in enumerate(zip(ys, xs)):
        deg = 0
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = y + dy, x + dx
            if 0 <= ny < mh and 0 <= nx < mw:
                deg += 1
                j = idx_map[ny, nx]
                if j >= 0:
                    mat[i, j] = -1.0
                else:
                    known.append((i, ny, nx))
        mat[i, i] = float(deg)
    solve = factorized(mat.tocsc())
    rows = np.array([k[0] for k in known], dtype=np.int32)
    ky = np.array([k[1] for k in known], dtype=np.int32)
    kx = np.array([k[2] for k in known], dtype=np.int32)

    out = patches.copy()
    n_frames = patches.shape[0]
    rhs = np.zeros((n, n_frames * 3), dtype=np.float64)
    vals = patches[:, ky, kx, :].reshape(n_frames, -1, 3).transpose(1, 0, 2).reshape(-1, n_frames * 3)
    np.add.at(rhs, rows, vals)
    sol = solve(rhs)
    out[:, ys, xs, :] = np.clip(sol.reshape(n, n_frames, 3).transpose(1, 0, 2), 0, 255)
    return out


@functools.lru_cache(maxsize=1)
def _has_videotoolbox(ffmpeg: str) -> bool:
    out = subprocess.run([ffmpeg, "-hide_banner", "-encoders"], capture_output=True, text=True).stdout
    return "h264_videotoolbox" in out


def _encode_overlay(
    ffmpeg: str, src: str, dst: str, raw_patch: bytes,
    pw: int, ph: int, px: int, py: int, fps: str, *, keep_audio: bool = False,
) -> None:
    codecs = (
        [["-c:v", "h264_videotoolbox", "-b:v", "8M"]] if _has_videotoolbox(ffmpeg) else []
    ) + [["-c:v", "libx264", "-preset", "veryfast", "-crf", "16"]]
    audio_args = (
        ["-map", "0:a?", "-c:a", "copy", "-metadata:s:a", "handler_name=SoundHandler"]
        if keep_audio else ["-an"]
    )
    last_err = ""
    for v_args in codecs:
        cmd = [
            ffmpeg, "-nostdin", "-v", "error", "-y",
            "-i", src,
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{pw}x{ph}", "-r", fps, "-i", "-",
            "-filter_complex", f"[0:v][1:v]overlay=x={px}:y={py}:eof_action=pass[v]",
            "-map", "[v]", *audio_args, "-map_metadata", "-1", *v_args, "-pix_fmt", "yuv420p", dst,
        ]
        res = subprocess.run(cmd, input=raw_patch, capture_output=True, timeout=600)
        if res.returncode == 0:
            return
        last_err = res.stderr.decode("utf-8", "replace")[-500:]
    raise RuntimeError(f"FFmpeg xóa watermark lỗi: {last_err}")


def remove_star_watermark(src: str, dst: str, *, keep_audio: bool = False) -> dict | None:
    """Xóa watermark ngôi sao góc dưới phải nếu tìm thấy; trả về metadata hoặc None."""
    info = detect_star_watermark(src)
    if info is None:
        return None

    pad = 6
    sz = info["size"]
    px = max(0, (info["x"] - pad) & ~1)
    py = max(0, (info["y"] - pad) & ~1)
    pw = min(info["width"] - px, sz + 2 * pad + 1) & ~1
    ph = min(info["height"] - py, sz + 2 * pad + 1) & ~1

    ffmpeg = ffmpeg_bin()
    raw = subprocess.run(
        [
            ffmpeg, "-v", "error", "-i", src,
            "-vf", f"crop={pw}:{ph}:{px}:{py}",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
        ],
        capture_output=True, check=True,
    ).stdout
    frame_bytes = pw * ph * 3
    n_frames = len(raw) // frame_bytes
    if n_frames == 0:
        return None

    frames = np.frombuffer(raw[: n_frames * frame_bytes], dtype=np.uint8).reshape(n_frames, ph, pw, 3).astype(np.float32)
    shape = _refine_shape_subpixel(frames, info["x"] - px, info["y"] - py, sz)
    mask_full = binary_dilation(shape > 0.02, iterations=2)
    inp = _harmonic_inpaint_batch(frames, mask_full)

    # Đo chi tiết trên khung GỐC ở vòng nền ngoài mask: đo trong lớp đã tách thì viền sao còn sót
    # sẽ tự tạo gradient và luôn chọn nhầm nhánh tách lớp.
    ring = binary_dilation(mask_full, iterations=5) & ~mask_full
    ring_detail = np.array([
        np.percentile(np.hypot(sobel(g, axis=1), sobel(g, axis=0))[ring], 92) for g in frames.mean(3)
    ])

    a_map = _estimate_alpha_map(frames, inp, mask_full, ring_detail < 40.0)
    if a_map is None:
        a_map = shape * _estimate_alpha(frames, shape)
    a = a_map[..., None]
    unb = np.clip((frames - a * 255.0) / np.maximum(1.0 - a, 0.05), 0, 255)

    w_unb = np.clip((ring_detail - 60.0) / 60.0, 0.0, 1.0)[:, None, None, None]
    cleaned = np.clip(w_unb * unb + (1.0 - w_unb) * inp, 0, 255).astype(np.uint8)

    _encode_overlay(ffmpeg, src, dst, cleaned.tobytes(), pw, ph, px, py, info["fps"], keep_audio=keep_audio)
    info["alpha"] = round(float(np.median(a_map[shape > 0.75])), 3)
    return info
