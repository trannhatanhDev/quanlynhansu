#!/usr/bin/env bash
# Kiểm tra backup.sh: mysqldump lỗi hoặc dừng giữa chừng thì không được để lại bản sao lưu.
# Dùng docker, mysqldump giả nên không cần MySQL. Chạy: bash scripts/tests/backup.test.sh
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin" "$WORK/app/storage"

cat > "$WORK/bin/docker" <<'SH'
#!/usr/bin/env bash
# Giả lập: container chính là máy đang chạy test.
case "$1" in
  compose) echo "${@: -1}" ;;
  cp) cp "${2#*:}" "$3" ;;
  exec) shift 2
    if [ "$1" = sh ]; then exec sh -c "${3//\/app\/storage/$FAKE_STORAGE}"; else exec "$@"; fi ;;
esac
SH
cat > "$WORK/bin/mysqldump" <<'SH'
#!/usr/bin/env bash
[ "$MYSQL_PWD" = "mat khau" ] || { echo "sai mật khẩu" >&2; exit 1; }
[ "$MODE" = error ] && { echo "mysqldump: mất kết nối" >&2; exit 2; }
echo "CREATE DATABASE qlns;"
[ "$MODE" = truncated ] && exit 0
echo "-- Dump completed on 2026-01-01  0:00:00"
SH
chmod +x "$WORK/bin/"*

failed=0
check() { # tên, chế độ, mã thoát mong đợi (0 hoặc 1), số bản sao lưu mong đợi
  local out="$WORK/out-$2" code=0 count
  PATH="$WORK/bin:$PATH" MODE="$2" FAKE_STORAGE="$WORK/app/storage" \
    MYSQL_ROOT_PASSWORD='mat khau' MYSQL_DATABASE=qlns \
    bash "$ROOT/scripts/backup.sh" "$out" >"$WORK/log" 2>&1 || code=1
  count=$(find "$out" -name manifest.txt | wc -l | tr -d ' ')
  dirs=$(find "$out" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')
  if [ "$code" = "$3" ] && [ "$count" = "$4" ] && [ "$dirs" = "$4" ]; then echo "ĐẠT  $1"
  else echo "LỖI  $1 (mã thoát $code, $dirs thư mục, $count bản kê)"; cat "$WORK/log"; failed=1; fi
}
check "sao lưu trọn vẹn" ok 0 1
check "mysqldump báo lỗi" error 1 0
check "bản dump bị cắt giữa chừng" truncated 1 0
exit $failed
