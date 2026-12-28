#!/usr/bin/env bash
# Kiểm tra apps/web/nginx.conf giữ đúng giao thức gốc (X-Forwarded-Proto) khi đứng sau Caddy.
# Cần Docker; chỉ tạo mạng và container tạm, tự xoá. Chạy: bash scripts/tests/proxy.test.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && (pwd -W 2>/dev/null || pwd))"
ID="qlns-proxy-test-$$"
cleanup() { docker rm -f "$ID-web" "$ID-stub" >/dev/null 2>&1 || true; docker network rm "$ID" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker network create "$ID" >/dev/null
# Dịch vụ giả thay cho api và onlyoffice: trả lại giao thức nhận được.
docker run -d --name "$ID-stub" --network "$ID" --network-alias api --network-alias onlyoffice nginx:alpine \
  sh -c 'echo "server { listen 80; listen 3000; location / { return 200 \$http_x_forwarded_proto; } }" > /etc/nginx/conf.d/default.conf && nginx -g "daemon off;"' >/dev/null
docker run -d --name "$ID-web" --network "$ID" -v "$ROOT/apps/web/nginx.conf:/etc/nginx/conf.d/default.conf:ro" nginx:alpine >/dev/null

get() { docker exec "$ID-web" curl -s -m 5 ${2:+-H "X-Forwarded-Proto: $2"} "http://127.0.0.1$1"; }
for _ in $(seq 20); do [ "$(get /api/x || true)" = http ] && break; sleep 0.5; done
failed=0
check() { # đường dẫn, giao thức gửi vào, giao thức mong đợi
  local got; got="$(get "$1" "$2" || true)"
  if [ "$got" = "$3" ]; then echo "ĐẠT  $1 (${2:-không có}) -> $got"
  else echo "LỖI  $1 (${2:-không có}): nhận '$got', cần '$3'"; failed=1; fi
}
for path in /api/x /editor/x /onlyoffice/x; do
  check "$path" https https
  check "$path" "" http
  check "$path" 'javascript' http
done
exit $failed
