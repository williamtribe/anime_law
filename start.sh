#!/usr/bin/env bash
cd "$(dirname "$0")"
PORT=${PORT:-8000}
echo "http://localhost:$PORT 에서 실행 중 (종료: Ctrl+C)"
( sleep 1; (command -v open >/dev/null && open "http://localhost:$PORT") || (command -v xdg-open >/dev/null && xdg-open "http://localhost:$PORT") ) >/dev/null 2>&1 &
python3 -m http.server "$PORT"
