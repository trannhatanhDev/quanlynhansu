#!/usr/bin/env bash
# Khôi phục hệ thống từ một bản sao lưu của backup.sh. CẢNH BÁO: thay toàn bộ dữ liệu hiện tại.
# Dùng: ./scripts/restore.sh <thư_mục_sao_lưu> [--yes] [--no-safety-backup]
# Trước khi khôi phục tự sao lưu trạng thái hiện tại (tiền tố "truoc-khoi-phuc").
set -euo pipefail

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
while read -r name _ _ hash; do
  case "$name" in db.sql.gz|storage.tar.gz)
    expected="${hash#SHA256=}"
    actual="$(sha256sum "$FOLDER/$name" | cut -d' ' -f1 | tr a-f A-F)"
    [ "$actual" = "$expected" ] || { echo "$name sai mã SHA-256: bản sao lưu hỏng, không khôi phục." >&2; exit 1; } ;;
  esac
done < "$FOLDER/manifest.txt"
echo "Bản sao lưu hợp lệ: $FOLDER"
sed -n '1,2p' "$FOLDER/manifest.txt" | sed 's/^/  /'

if [ "$YES" -ne 1 ]; then
  echo; echo "CẢNH BÁO: toàn bộ dữ liệu hiện tại sẽ bị thay bằng bản sao lưu này."
  read -r -p "Gõ KHOI PHUC để tiếp tục: " answer
  [ "$answer" = "KHOI PHUC" ] || { echo "Đã hủy, không thay đổi gì."; exit 0; }
fi

cd "$ROOT"
if [ "$SAFETY" -eq 1 ]; then
  echo "Sao lưu trạng thái hiện tại trước khi khôi phục..."
  PREFIX=truoc-khoi-phuc bash "$ROOT/scripts/backup.sh" "$(dirname "$FOLDER")" 0 >/dev/null
fi

echo "Tạm dừng API và web..."
"${COMPOSE[@]}" stop web api

echo "Khôi phục CSDL..."
MYSQL="$("${COMPOSE[@]}" ps -q mysql | head -n1)"
docker cp "$FOLDER/db.sql.gz" "$MYSQL:/tmp/qlns-restore.sql.gz"
docker exec "$MYSQL" sh -c 'gunzip -c /tmp/qlns-restore.sql.gz | mysql -uroot -p"$MYSQL_ROOT_PASSWORD" --default-character-set=utf8mb4 2>/dev/null; code=$?; rm -f /tmp/qlns-restore.sql.gz; exit $code'

echo "Khôi phục file đính kèm..."
"${COMPOSE[@]}" run --rm --no-deps -v "$FOLDER:/backup:ro" --entrypoint sh api -c 'find /app/storage -mindepth 1 -delete && tar -xzf /backup/storage.tar.gz -C /app/storage'

echo "Khởi động lại..."
"${COMPOSE[@]}" up -d api web
sleep 8
echo "Xong. Hãy đăng nhập và kiểm tra dữ liệu."
