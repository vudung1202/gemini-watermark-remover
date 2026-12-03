#!/bin/sh
# Mở WebUI xoá watermark ở cổng 8502. Thêm tham số Streamlit phía sau nếu cần, ví dụ --server.port 8600.
cd "$(dirname "$0")" && exec uv run streamlit run app.py --theme.base theme.toml --server.port 8502 "$@"
