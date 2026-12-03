import subprocess

import numpy as np

from watermark import _star_template, detect_star_watermark, ffmpeg_bin, remove_star_watermark


def _make_synthetic_video(path: str, *, with_star: bool, alpha: float = 0.28, dark: bool = False) -> tuple[int, int]:
    w, h, n_frames, fps = 360, 640, 24, 12
    # Tạo video nền chuyển màu theo thời gian để mô phỏng cảnh động.
    t = np.linspace(0, 1, n_frames, dtype=np.float32)[:, None, None]
    yy, xx = np.mgrid[0:h, 0:w]
    base = np.zeros((n_frames, h, w, 3), dtype=np.float32)
    base[..., 0] = 60 + 80 * t + (xx / w) * 40
    base[..., 1] = 40 + 60 * (1 - t) + (yy / h) * 30
    base[..., 2] = 90 + 40 * t
    if dark:
        base *= 0.25

    sx, sy, sz = 280, 560, 28
    if with_star:
        tmpl = _star_template(sz)[..., None] * alpha
        region = base[:, sy : sy + sz, sx : sx + sz, :]
        base[:, sy : sy + sz, sx : sx + sz, :] = tmpl * 255.0 + (1.0 - tmpl) * region

    frames = np.clip(base, 0, 255).astype(np.uint8)
    cmd = [
        ffmpeg_bin(), "-nostdin", "-v", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-",
        "-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p", path,
    ]
    subprocess.run(cmd, input=frames.tobytes(), check=True)
    return sx, sy


def test_detect_skips_clean_video(tmp_path):
    clean = str(tmp_path / "clean.mp4")
    _make_synthetic_video(clean, with_star=False)
    assert detect_star_watermark(clean) is None
    assert remove_star_watermark(clean, str(tmp_path / "out.mp4")) is None


def test_detect_and_remove_star_watermark(tmp_path):
    src = str(tmp_path / "wm.mp4")
    dst = str(tmp_path / "out.mp4")
    sx, sy = _make_synthetic_video(src, with_star=True)

    info = remove_star_watermark(src, dst)
    assert info is not None
    assert abs(info["x"] - sx) <= 2 and abs(info["y"] - sy) <= 2
    assert 0.18 <= info["alpha"] <= 0.38

    # Kiểm tra độ sáng vùng ngôi sao ở output trở về gần với nền xung quanh.
    raw = subprocess.run(
        [ffmpeg_bin(), "-v", "error", "-i", dst, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True, check=True,
    ).stdout
    frame = np.frombuffer(raw, dtype=np.uint8).reshape(640, 360, 3).astype(np.float32)
    core = frame[sy + 8 : sy + 20, sx + 8 : sx + 20].mean()
    ring = frame[sy - 8 : sy - 2, sx + 8 : sx + 20].mean()
    assert abs(core - ring) < 6.0


def test_remove_watermark_keeps_original_audio(tmp_path):
    no_audio = str(tmp_path / "wm_no_audio.mp4")
    with_audio = str(tmp_path / "wm_audio.mp4")
    dst = str(tmp_path / "out_audio.mp4")
    _make_synthetic_video(no_audio, with_star=True)
    ffmpeg = ffmpeg_bin()
    subprocess.run(
        [
            ffmpeg, "-nostdin", "-v", "error", "-y",
            "-i", no_audio, "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
            "-c:v", "copy", "-c:a", "aac", "-shortest", with_audio,
        ],
        check=True,
    )
    info = remove_star_watermark(with_audio, dst, keep_audio=True)
    assert info is not None
    audio_streams = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_name", "-of", "csv=p=0", dst],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    assert audio_streams == "aac"


def test_remove_strong_star_on_dark_background(tmp_path):
    # Logo đậm (alpha 0.55) trên nền tối: trước đây alpha bị kẹp 0.45 nên còn lại ngôi sao xám.
    src = str(tmp_path / "wm_dark.mp4")
    dst = str(tmp_path / "out_dark.mp4")
    sx, sy = _make_synthetic_video(src, with_star=True, alpha=0.55, dark=True)

    assert remove_star_watermark(src, dst) is not None
    raw = subprocess.run(
        [ffmpeg_bin(), "-v", "error", "-i", dst, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        capture_output=True, check=True,
    ).stdout
    frames = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 640, 360, 3).astype(np.float32)
    core = frames[:, sy + 8 : sy + 20, sx + 8 : sx + 20].mean((1, 2, 3))
    ring = frames[:, sy - 8 : sy - 2, sx + 8 : sx + 20].mean((1, 2, 3))
    assert np.abs(core - ring).max() < 6.0
