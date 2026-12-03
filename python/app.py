"""WebUI xoá watermark ngôi sao Gemini / Veo khỏi video, chạy offline, không gọi AI.

Chạy: sh run.sh   (Streamlit + theme.toml, cổng 8502)
Thuật toán: watermark.py (Reverse Alpha Blending + nội suy Laplace).
"""

import base64
import html
import io
import os
import subprocess
import tempfile
import time
import zipfile
from datetime import datetime
from uuid import uuid4

import streamlit as st
from PIL import Image, ImageOps

from watermark import ffmpeg_bin, probe_video, remove_star_watermark

STORAGE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "storage")
UPLOAD_DIR = os.path.join(STORAGE, "uploads")
OUTPUT_DIR = os.path.join(STORAGE, "outputs")
VIDEO_TYPES = ["mp4", "mov"]
MAX_UPLOAD_BYTES = 200 * 1024 * 1024


def save_upload(uploaded) -> str:
    """Lưu video tải lên vào storage/uploads/ dưới tên uuid: không đè file cũ, không path traversal."""
    ext = os.path.splitext(uploaded.name)[1].lower()
    if ext.lstrip(".") not in VIDEO_TYPES:
        raise ValueError(f"chỉ nhận MP4 hoặc MOV, file này có đuôi {ext or '(trống)'}")
    if uploaded.size > MAX_UPLOAD_BYTES:
        raise ValueError(f"file nặng {uploaded.size / 1024 ** 2:.0f} MB, vượt giới hạn 200 MB")
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    path = os.path.join(UPLOAD_DIR, f"{uuid4().hex}{ext}")
    with open(path, "wb") as fh:
        fh.write(uploaded.getbuffer())
    return path


@st.cache_data(show_spinner=False, max_entries=128)
def thumbnail(data: bytes, width: int) -> str:
    """Ảnh cắt giữa theo khung 9:16. Ảnh hỏng trả về chuỗi rỗng."""
    try:
        image = ImageOps.fit(Image.open(io.BytesIO(data)).convert("RGB"), (width, width * 16 // 9))
    except OSError:
        return ""
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=82)
    return "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode()


@st.cache_data(show_spinner=False, max_entries=32)
def video_meta(data: bytes, ext: str) -> tuple[float, int, int, str]:
    """Đọc thời lượng, kích thước và ảnh khung đầu tiên (base64) cho video upload."""
    with tempfile.NamedTemporaryFile(suffix=ext or ".mp4", delete=False) as tmp:
        tmp.write(data)
        tmp_path = tmp.name
    try:
        width, height, _, dur = probe_video(tmp_path)
        raw = subprocess.run(
            [ffmpeg_bin(), "-v", "error", "-ss", "0.2", "-i", tmp_path,
             "-frames:v", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "-"],
            capture_output=True,
        ).stdout
        thumb = thumbnail(raw, 72) if raw else ""
        return dur, width, height, thumb
    except (subprocess.SubprocessError, OSError):
        return 0.0, 0, 0, ""
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


def video_storyboard_html(files: list, metas: list[tuple[float, int, int, str]], total: float) -> str:
    """Danh sách video upload kèm thời lượng gốc và thanh thời gian."""
    track = "".join('<span class="vd-seg"></span>' for _ in files)
    rows = []
    t = 0.0
    for f, (dur, w, h, thumb) in zip(files, metas):
        img = f'<img src="{thumb}" alt="">' if thumb else ""
        dim = f"{w}×{h}" if w and h else ""
        rows.append(
            f'<li>{img}<div class="vd-name"><span>{html.escape(os.path.splitext(f.name)[0])}</span>'
            f'<small>từ {clock(t)} · gốc {seconds_vi(dur)}s {dim}</small></div></li>'
        )
        t += dur
    return (
        f'<div class="vd-track" aria-hidden="true">{track}</div>'
        f'<div class="vd-ticks"><span>0:00</span><span>{clock(total)}</span></div>'
        f'<ol class="vd-list">{"".join(rows)}</ol>'
    )


def seconds_vi(value: float) -> str:
    return f"{value:.1f}".replace(".", ",")


def clock(value: float) -> str:
    return f"{int(value) // 60}:{int(value) % 60:02d}"


def pack_zip(items: list[dict]) -> bytes:
    """Đóng gói tất cả video đã xoá watermark thành 1 file .zip (không nén lại MP4)."""
    buf = io.BytesIO()
    seen: dict[str, int] = {}
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as zf:
        for item in items:
            stem = os.path.splitext(item["name"])[0]
            count = seen.get(stem, 0) + 1
            seen[stem] = count
            arc_name = f"{stem}-sach.mp4" if count == 1 else f"{stem}-{count}-sach.mp4"
            zf.write(item["path"], arcname=arc_name)
    return buf.getvalue()


CSS = """
<style>
:root {
  --ground: #000; --surface: #111; --raised: #2a2a2a; --border: #1a1a1a; --control: #444;
  --text: #fff; --muted: #b4b4b4; --faint: #949494; --accent: #4fd8d6;
  --gap: 14px; --pad: 22px; --radius-card: 20px;
}
[data-testid="stHeader"], [data-testid="stToolbar"], [data-testid="stDecoration"] { display: none; }
[data-testid="stMainBlockContainer"] { max-width: 1298px; padding: 0 29px 64px; overflow-x: clip; }
[data-testid="stVerticalBlock"], [data-testid="stHorizontalBlock"] { gap: var(--gap); }
h1, h2, h3 { letter-spacing: 0; padding: 0 !important; }
p, li, [data-testid="stWidgetLabel"] p { font-size: 14px !important; }
.num { font-variant-numeric: tabular-nums; }

/* Top bar: tên sản phẩm, một đường kẻ 1px phía dưới. */
.st-key-topbar { border-bottom: 1px solid var(--border); padding: 14px 0; }
.vd-brand { display: flex; align-items: center; gap: 10px; }
.vd-brand b { font-size: 16px; font-weight: 600; }
.vd-brand span { color: var(--muted); }
.vd-sub { color: var(--muted); margin: 6px 0 0; }

/* Card: một bậc sáng hơn nền, không viền, không bóng. */
[class*="st-key-card_"] { background: var(--surface); border-radius: var(--radius-card); padding: var(--pad); }
.vd-head { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; }
.vd-head h3 { font-size: 16px; font-weight: 600; margin: 0; }
.vd-head span { color: var(--faint); font-size: 12px; white-space: nowrap; }
.vd-hint { color: var(--muted); font-size: 13px !important; margin: 0; }

/* File uploader: bỏ chữ tiếng Anh của Streamlit. */
[data-testid="stFileUploaderDropzoneInstructions"] { display: none; }
[data-testid="stFileUploaderDropzone"] button:not([data-testid="stBaseButton-minimal"]) * { display: none; }
[data-testid="stFileUploaderDropzone"] button:not([data-testid="stBaseButton-minimal"]) {
  border: 1px solid var(--control); border-radius: 999px; padding: 6px 16px; min-height: 32px; color: var(--text); }
[data-testid="stFileUploaderDropzone"] button:not([data-testid="stBaseButton-minimal"])::after {
  content: "Chọn file"; font-size: 14px; }
[data-testid="stFileUploaderDropzone"] button[aria-label="Add files"]::after { content: "Thêm file"; }

/* Nút chính: đảo màu, viên thuốc trắng chữ đen. */
.st-key-create button { background: #fff; color: #000; border: 0; min-height: 36px; padding: 0 20px; white-space: nowrap; }
.st-key-create button:hover { background: #e6e6e6; color: #000; }
.st-key-create button:disabled { background: var(--raised); color: var(--faint); }
@keyframes vd-spin { to { transform: rotate(360deg); } }
.st-key-reset button { min-height: 36px; padding: 0 16px; white-space: nowrap; }
.vd-voice { color: var(--muted); margin: 0; }
.vd-voice b { color: var(--text); font-weight: 500; }

/* Xem trước: video đầu tiên + danh sách video theo thời gian. */
.vd-preview { display: grid; grid-template-columns: 240px 1fr; gap: var(--gap); align-items: start; }
.vd-frame { margin: 0; aspect-ratio: 9 / 16; border-radius: 12px; overflow: hidden; background: var(--raised); }
.vd-frame.empty { background: none; border: 1px dashed var(--control); display: flex; align-items: center;
  justify-content: center; padding: 24px; text-align: center; color: var(--muted); }
.vd-track { display: flex; gap: 2px; height: 6px; }
.vd-seg { flex: 1; background: var(--accent); border-radius: 1px; }
.vd-ticks { display: flex; justify-content: space-between; color: var(--faint); font-size: 12px;
  margin: 6px 0 10px; font-variant-numeric: tabular-nums; }
.vd-list { list-style: none; margin: 0 !important; padding: 0 !important; max-height: 460px; overflow-y: auto; }
.vd-list li { display: flex; align-items: center; gap: 12px; padding: 6px 0; margin: 0 !important; }
.vd-list img { width: 36px; height: 64px; object-fit: cover; border-radius: 6px; flex: none; }
.vd-name { display: flex; flex-direction: column; min-width: 0; }
.vd-name span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vd-name small { color: var(--faint); font-size: 12px; font-variant-numeric: tabular-nums; }
.vd-empty { color: var(--muted); border: 1px dashed var(--control); border-radius: 8px; padding: 12px; margin: 0; }
.st-key-preview_video video { border-radius: 12px; max-height: 533px; }

/* Số liệu kết quả: một dải chia bằng đường 1px, nhãn trên, số dưới. */
.vd-facts { display: grid; grid-template-columns: repeat(3, 1fr); }
.vd-facts div { padding: 0 16px; border-left: 1px solid var(--control); }
.vd-facts div:first-child { padding-left: 0; border-left: 0; }
.vd-facts small { color: var(--muted); font-size: 12px; display: block; }
.vd-facts b { font-size: 24px; font-weight: 400; font-variant-numeric: tabular-nums; }
.vd-facts i { font-style: normal; color: var(--muted); font-size: 14px; }

/* Máy tính bảng: card xem trước hẹp nên khung và danh sách xếp chồng. */
@media (max-width: 1100px) {
  .vd-preview { grid-template-columns: 1fr; }
  .vd-frame { max-width: 240px; }
  .st-key-card_preview [data-testid="stHorizontalBlock"] { flex-direction: column; }
  .st-key-card_preview [data-testid="stColumn"] { width: 100% !important; flex: 1 1 auto !important; }
}
@media (max-width: 640px) {
  [data-testid="stMainBlockContainer"] { padding: 0 16px 48px; }
  .st-key-topbar { padding: 10px 0; }
  .vd-brand span { display: none; }
  [class*="st-key-card_"] { padding: 16px; }
  .st-key-actions_row { justify-content: flex-start !important; }
  .vd-frame.empty { aspect-ratio: auto; min-height: 120px; max-width: none; padding: 18px; }
  .vd-facts div { padding: 0 10px; }
  .vd-facts b { font-size: 20px; }
}
</style>
"""

# Mark: khung dọc 9:16 với nút phát màu dữ liệu. st.html lọc bỏ <svg> nội tuyến nên nhúng qua <img>.
MARK_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="32" viewBox="0 0 18 32">'
    '<rect x="0.75" y="0.75" width="16.5" height="30.5" rx="3" fill="none" stroke="#fff" stroke-width="1.5"/>'
    '<path d="M6.5 11.5 L12.5 16 L6.5 20.5 Z" fill="#4fd8d6"/></svg>'
)
MARK = (f'<img src="data:image/svg+xml;base64,{base64.b64encode(MARK_SVG.encode()).decode()}" '
        'width="18" height="32" alt="">')

st.set_page_config(page_title="Xoá watermark", page_icon=":material/auto_fix_high:", layout="wide")
st.html(CSS)

with st.container(key="topbar"):
    st.html(f'<div class="vd-brand">{MARK}<b>Xoá logo</b><span>watermark ngôi sao Gemini · Veo, chạy offline</span></div>')


def _reset_form():
    """Xoá video đã tải và kết quả cũ."""
    st.session_state.pop("result", None)
    st.session_state["form_version"] = st.session_state.get("form_version", 0) + 1


form_ver = st.session_state.get("form_version", 0)
title_slot = st.container()
# Trên điện thoại hai cột xếp chồng: video nguồn trước, xem trước/kết quả sau.
form_col, preview_col = st.columns(2)
preview_slot = preview_col.container(key="card_preview")

with form_col, st.container(key="card_upload"):
    st.html('<div class="vd-head"><h3>Video nguồn</h3><span>MP4 · MOV · tối đa 200 MB</span></div>')
    videos_in = st.file_uploader(
        "Video nguồn", type=VIDEO_TYPES, accept_multiple_files=True,
        label_visibility="collapsed", key=f"upload_{form_ver}",
    ) or []
    video_metas = [video_meta(f.getvalue(), os.path.splitext(f.name)[1]) for f in videos_in]
    st.html('<p class="vd-hint">Chỉ xoá watermark ngôi sao góc dưới phải; giữ nguyên 100% nội dung, '
            'kích thước, thời lượng và âm thanh gốc.</p>')

with title_slot:
    title_col, action_col = st.columns([3, 2], vertical_alignment="center")
    with title_col:
        st.title("Xoá watermark", anchor=False)
        total_src = sum(m[0] for m in video_metas)
        first_fact = f"{len(videos_in)} video ({seconds_vi(total_src)} giây)" if videos_in else "Chưa có video"
        st.html(f'<p class="vd-sub num">{first_fact} · giữ nguyên nội dung và âm thanh gốc</p>')
    is_busy = bool(st.session_state.get("pending_job"))
    if is_busy:
        st.html("<style>.st-key-create [data-testid='stIconMaterial'] { animation: vd-spin 0.9s linear infinite; }</style>")
    with action_col.container(key="actions_row", horizontal=True, horizontal_alignment="right", vertical_alignment="center"):
        if st.session_state.get("result") or videos_in:
            st.button(
                "Làm mới", key="reset", icon=":material/restart_alt:",
                on_click=_reset_form, disabled=is_busy, help="Xoá file đã tải và kết quả cũ",
            )
        create = st.button(
            "Đang xoá…" if is_busy else "Xoá watermark",
            key="create",
            icon=":material/progress_activity:" if is_busy else ":material/auto_fix_high:",
            disabled=not videos_in or is_busy,
            help="Cần ít nhất 1 video" if not videos_in else "Chỉ mất khoảng 1–2 giây cho mỗi video 10 giây",
        )
    if create:
        st.session_state.pop("result", None)
        st.session_state["pending_job"] = True
        st.rerun()

with preview_slot:
    result = st.session_state.get("result")
    if st.session_state.pop("pending_job", False):
        t0 = time.time()
        with st.status("Đang xoá watermark", expanded=True) as status:
            items = []
            for f, (dur, w, h, _) in zip(videos_in, video_metas):
                try:
                    saved_path = save_upload(f)
                except (ValueError, OSError) as exc:
                    status.update(label=f"Không dùng được video {f.name}", state="error", expanded=True)
                    st.error(f"Kiểm tra định dạng MP4/MOV và dung lượng dưới 200 MB. Chi tiết: {exc}")
                    st.stop()
                os.makedirs(OUTPUT_DIR, exist_ok=True)
                clean_path = os.path.join(OUTPUT_DIR, f"{uuid4().hex}.mp4")
                st.write(f"Đang xử lý {f.name}…")
                try:
                    wm_info = remove_star_watermark(saved_path, clean_path, keep_audio=True)
                except (RuntimeError, subprocess.SubprocessError) as exc:
                    status.update(label=f"Xoá watermark thất bại ở {f.name}", state="error", expanded=True)
                    st.error(str(exc))
                    st.stop()
                if wm_info:
                    st.write(f"Đã xoá watermark ở {f.name} (độ mờ {wm_info['alpha']:.0%})")
                    out_path = clean_path
                else:
                    st.write(f"{f.name}: không thấy watermark ngôi sao góc phải, giữ nguyên video gốc.")
                    out_path = saved_path
                items.append({"name": f.name, "path": out_path, "dur": dur, "w": w, "h": h, "wm": wm_info})
            status.update(label="Xong", state="complete")
        st.session_state["result"] = {
            "items": items, "took": time.time() - t0, "created": datetime.now().strftime("%H:%M"),
        }
        st.rerun()

    if result:
        # Trên điện thoại, kết quả lên đầu thay vì nằm dưới phần tải video.
        st.html('<style>@media (max-width: 640px) { [data-testid="stColumn"]:has(.st-key-card_preview) '
                '{ order: -1; } }</style>')
        items = result["items"]
        st.html(f'<div class="vd-head"><h3>Video đã xoá watermark</h3><span>lúc {result["created"]} · '
                f'{seconds_vi(result["took"])} giây</span></div>')
        if len(items) > 1:
            st.download_button(
                f"Tải tất cả ({len(items)} video .zip)",
                data=pack_zip(items),
                file_name=f"video-sach-{result['created'].replace(':', '')}.zip",
                mime="application/zip",
                icon=":material/folder_zip:",
                key="dl_clean_all",
            )
        for idx, item in enumerate(items):
            stem = os.path.splitext(item["name"])[0]
            vcol, lcol = st.columns([300, 255])
            with vcol, st.container(key=f"result_clean_{idx}"):
                st.video(item["path"])
            with lcol:
                wm = item["wm"]
                status_text = f"Đã xoá · độ mờ {wm['alpha']:.0%}" if wm else "Không thấy watermark"
                st.html(
                    f'<p class="vd-voice"><b>{html.escape(item["name"])}</b><br>'
                    f'{seconds_vi(item["dur"])} giây · {item["w"]}×{item["h"]} · {status_text}</p>'
                )
                with open(item["path"], "rb") as fh:
                    st.download_button(
                        "Tải video .mp4", fh, file_name=f"{stem}-sach.mp4",
                        mime="video/mp4", icon=":material/download:", key=f"dl_clean_item_{idx}",
                    )
        first = items[0]
        st.html(
            '<div class="vd-facts">'
            f'<div><small>Thời lượng gốc</small><b>{seconds_vi(sum(i["dur"] for i in items))}</b> <i>giây</i></div>'
            f'<div><small>Kích thước</small><b>{first["w"]}×{first["h"]}</b></div>'
            f'<div><small>Xử lý</small><b>{seconds_vi(result["took"])}</b> <i>giây</i></div></div>'
        )
    else:
        st.html('<div class="vd-head"><h3>Xem trước</h3><span>giữ nguyên gốc</span></div>')
        if videos_in:
            vcol, lcol = st.columns([240, 315])
            with vcol, st.container(key="preview_video"):
                st.video(videos_in[0])
            with lcol:
                st.html(video_storyboard_html(videos_in, video_metas, total_src))
        else:
            st.html(
                '<div class="vd-preview"><div class="vd-frame empty">Video cần xoá watermark sẽ hiện ở đây.</div>'
                '<p class="vd-empty">Chưa có video nào. Hệ thống tự tìm và xoá watermark ngôi sao góc phải, '
                'giữ nguyên hình ảnh, thời lượng và âm thanh gốc.</p></div>'
            )
