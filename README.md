# Xoá logo

Xoá watermark ngôi sao bán trong suốt (kiểu Gemini / Veo) ở góc dưới phải video. Giữ nguyên nội dung, kích thước,
thời lượng và âm thanh gốc, đồng thời bỏ metadata C2PA. Là app web (PWA): video được xử lý ngay trên máy bằng WebCodecs,
không gửi lên server, cài ra màn hình chính và dùng được khi không có mạng. Không gọi AI.

**Dùng thử:** https://vudung1202.github.io/gemini-watermark-remover/ — trên iPhone mở bằng Safari → Chia sẻ → Thêm vào MH chính.
Cần Safari iOS 16.4 trở lên, hoặc Chrome / Edge bản mới.

## Chạy trên máy

```bash
cd app
npm install
npm run dev        # http://localhost:4175
npm test           # test thuật toán và file zip (node --test)
npm run build && npx vite preview   # bản build, có service worker để thử offline
```

Mỗi lần push lên `main`, GitHub Actions (`.github/workflows/pages.yml`) chạy test, build rồi đưa lên GitHub Pages.

## Cách hoạt động

1. Lấy khoảng 10 khung ở góc dưới phải, tìm ngôi sao bằng normalized cross-correlation với mẫu chuẩn.
2. Đọc vùng nhỏ quanh logo ở mọi khung, căn vị trí dưới 1 px, nội suy Laplace phần bị che; khung có chữ hoặc cạnh sắc
   đi qua thì tách lớp bằng Reverse Alpha Blending với độ mờ học từ chính video.
3. Encode lại H.264, đè vùng đã sạch lên, chép nguyên âm thanh.

Không thấy watermark thì trả lại đúng file gốc.

## Thư mục

| Thư mục | Nội dung |
|---|---|
| `app/` | App web TypeScript + Vite + [mediabunny](https://mediabunny.dev). Thuật toán ở `app/src/watermark.ts` |
| `python/` | Bản gốc Python (`watermark.py`) và giao diện Streamlit chạy trên Mac: `cd python && uv sync && sh run.sh` (cần `brew install ffmpeg`) |

Bản TypeScript là bản port 1:1 của `python/watermark.py`: trên video Gemini thật, vị trí và độ mờ khớp tuyệt đối,
từng pixel lệch tối đa 1 mức sáng.

## Giấy phép

MIT
