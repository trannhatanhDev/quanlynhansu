#!/usr/bin/env bash
# Khôi phục hệ thống từ một bản sao lưu của backup.sh. CẢNH BÁO: thay toàn bộ dữ liệu hiện tại.
# Dùng: ./scripts/restore.sh <thư_mục_sao_lưu> [--yes] [--no-safety-backup]
# Trước khi khôi phục tự sao lưu trạng thái hiện tại (tiền tố "truoc-khoi-phuc").
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP="${1:?Dùng: restore.sh <thư_mục_sao_lưu> [--yes] [--no-safety-backup]}"
shift || true
YES=0; SAFETY=1
for arg in "$@"; do
  case "$arg" in --yes) YES=1 ;; --no-safety-backup) SAFETY=0 ;; *) echo "Tham số lạ: $arg" >&2; exit 1 ;; esac
done
PROJECT="${PROJECT:-qlns}"
COMPOSE=(docker compose -p "$PROJECT")
[ -n "${ENV_FILE:-}" ] && COMPOSE+=(--env-file "$ENV_FILE")

FOLDER="$(cd "$BACKUP" && pwd)"
for f in db.sql.gz storage.tar.gz manifest.txt; do
  [ -f "$FOLDER/$f" ] || { echo "Thiếu $FOLDER/$f: không phải bản sao lưu hợp lệ." >&2; exit 1; }
done

# Kiểm tra toàn vẹn theo bản kê trước khi đụng tới dữ liệu hiện tại.
checked=0
while read -r name _ _ hash; do
  case "$name" in db.sql.gz|storage.tar.gz)
    expected="${hash#SHA256=}"
    actual="$(sha256sum "$FOLDER/$name" | cut -d' ' -f1 | tr a-f A-F)"
    [ "$actual" = "$expected" ] || { echo "$name sai mã SHA-256: bản sao lưu hỏng, không khôi phục." >&2; exit 1; }
    checked=$((checked + 1)) ;;
  esac
done < <(tr -d '\r' < "$FOLDER/manifest.txt")
[ "$checked" -eq 2 ] || { echo "Bản kê thiếu mã SHA-256 của hai file: không khôi phục." >&2; exit 1; }
echo "Bản sao lưu hợp lệ: $FOLDER"
sed -n '1,2p' "$FOLDER/manifest.txt" | sed 's/^/  /'

if [ "$YES" -ne 1 ]; then
  echo; echo "CẢNH BÁO: toàn bộ dữ liệu hiện tại sẽ bị thay bằng bản sao lưu này."
  read -r -p "Gõ KHOI PHUC để tiếp tục: " answer
  [ "$answer" = "KHOI PHUC" ] || { echo "Đã hủy, không thay đổi gì."; exit 0; }
fi

cd "$ROOT"
MYSQL="$("${COMPOSE[@]}" ps -q mysql | head -n1)"
[ -n "$MYSQL" ] || { echo "MySQL không chạy (dự án $PROJECT)." >&2; exit 1; }

# Chạy một lệnh trong image của API (đã có tar), thấy cả bản sao lưu lẫn volume lưu trữ.
# Git Bash trên Windows tự đổi đường dẫn "/backup" thành sai nên phải tắt việc đổi đó.
MOUNT="$FOLDER"
if command -v cygpath >/dev/null 2>&1; then MOUNT="$(cygpath -m "$FOLDER")"; fi
in_api() {
  MSYS_NO_PATHCONV=1 "${COMPOSE[@]}" run --rm --no-deps -v "$MOUNT:/backup:ro" --entrypoint sh api -c "$1" </dev/null
}
# Bản sao lưu phải đọc được từ trong container TRƯỚC khi dừng hệ thống hay xoá gì.
in_api 'gzip -t /backup/db.sql.gz && tar -tzf /backup/storage.tar.gz >/dev/null' ||
  { echo "Không đọc được bản sao lưu từ Docker: không khôi phục, dữ liệu hiện tại giữ nguyên." >&2; exit 1; }

SAFETY_DIR=""
if [ "$SAFETY" -eq 1 ]; then
  echo "Sao lưu trạng thái hiện tại trước khi khôi phục..."
  SAFETY_DIR="$(PREFIX=truoc-khoi-phuc bash "$ROOT/scripts/backup.sh" "$(dirname "$FOLDER")" 0 | sed -n 's/^Xong\. Bản sao lưu: //p')"
fi

on_error() {
  echo "KHÔI PHỤC CHƯA XONG: dữ liệu có thể đang dở dang, API và web đang dừng." >&2
  if [ -n "$SAFETY_DIR" ]; then
    echo "Sửa nguyên nhân rồi chạy lại kèm --no-safety-backup, hoặc quay về trạng thái trước đó bằng:" >&2
    echo "  bash scripts/restore.sh '$SAFETY_DIR' --no-safety-backup" >&2
  fi
}
trap on_error ERR

echo "Tạm dừng API và web..."
"${COMPOSE[@]}" stop web api

echo "Khôi phục CSDL..."
docker cp "$FOLDER/db.sql.gz" "$MYSQL:/tmp/qlns-restore.sql.gz"
docker exec "$MYSQL" sh -c 'gunzip -c /tmp/qlns-restore.sql.gz | MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot --default-character-set=utf8mb4; code=$?; rm -f /tmp/qlns-restore.sql.gz; exit $code'

echo "Khôi phục file đính kèm..."
in_api 'find /app/storage -mindepth 1 -delete && tar -xzf /backup/storage.tar.gz -C /app/storage'

echo "Khởi động lại..."
"${COMPOSE[@]}" up -d api web
trap - ERR
sleep 8
echo "Xong. Hãy đăng nhập và kiểm tra dữ liệu."
