#!/usr/bin/env bash
# Sao lưu CSDL MySQL và file đính kèm của hệ thống Quản lý bổ nhiệm (máy chủ Linux).
# Dùng: ./scripts/backup.sh [thư_mục_đích] [số_bản_giữ_lại]
# Tạo <thư_mục_đích>/qlns-YYYYMMDD-HHMMSS gồm db.sql.gz, storage.tar.gz, manifest.txt.
# Biến môi trường: PROJECT (mặc định qlns), ENV_FILE (tùy chọn), PREFIX (mặc định qlns).
# Bản sao lưu chứa dữ liệu nhân sự nhạy cảm: cất nơi hạn chế truy cập, không commit lên git.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$ROOT/backups}"
KEEP="${2:-14}"
PROJECT="${PROJECT:-qlns}"
PREFIX="${PREFIX:-qlns}"
COMPOSE=(docker compose -p "$PROJECT")
[ -n "${ENV_FILE:-}" ] && COMPOSE+=(--env-file "$ENV_FILE")

cd "$ROOT"
MYSQL="$("${COMPOSE[@]}" ps -q mysql | head -n1)"
API="$("${COMPOSE[@]}" ps -q api | head -n1)"
[ -n "$MYSQL" ] && [ -n "$API" ] || { echo "Không thấy dịch vụ mysql/api đang chạy (dự án $PROJECT)." >&2; exit 1; }

mkdir -p "$OUT"
TARGET="$(cd "$OUT" && pwd)/$PREFIX-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$TARGET"
trap 'rm -rf "$TARGET"' ERR   # không để lại bản dở dang trông như hợp lệ

echo "1/3 Sao lưu CSDL..."
docker exec "$MYSQL" sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers --add-drop-database --default-character-set=utf8mb4 --databases "$MYSQL_DATABASE" 2>/dev/null | gzip > /tmp/qlns-db.sql.gz && gzip -t /tmp/qlns-db.sql.gz'
docker cp "$MYSQL:/tmp/qlns-db.sql.gz" "$TARGET/db.sql.gz"
docker exec "$MYSQL" rm -f /tmp/qlns-db.sql.gz

echo "2/3 Sao lưu file đính kèm..."
docker exec "$API" sh -c 'tar -czf /tmp/qlns-storage.tar.gz -C /app/storage . && gzip -t /tmp/qlns-storage.tar.gz'
docker cp "$API:/tmp/qlns-storage.tar.gz" "$TARGET/storage.tar.gz"
docker exec "$API" rm -f /tmp/qlns-storage.tar.gz

echo "3/3 Ghi bản kê..."
{
  echo "Sao luu he thong Quan ly bo nhiem"
  echo "Thoi diem: $(date '+%Y-%m-%d %H:%M:%S')"
  echo "Du an Docker: $PROJECT"
  for name in db.sql.gz storage.tar.gz; do
    size=$(wc -c < "$TARGET/$name" | tr -d ' ')
    [ "$size" -ge 20 ] || { echo "File $name rỗng, sao lưu không hợp lệ." >&2; exit 1; }
    echo "$name  $size byte  SHA256=$(sha256sum "$TARGET/$name" | cut -d' ' -f1 | tr a-f A-F)"
  done
} > "$TARGET/manifest.txt"
trap - ERR

if [ "$KEEP" -gt 0 ]; then
  ls -1d "$OUT"/"$PREFIX"-[0-9]*-[0-9]* 2>/dev/null | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
    echo "Xóa bản cũ: $(basename "$old")"; rm -rf "$old"
  done
fi
echo "Xong. Bản sao lưu: $TARGET"
