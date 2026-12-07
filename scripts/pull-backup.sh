#!/usr/bin/env bash
# Tải các bản sao lưu chưa có từ máy chủ về máy này, kiểm tra SHA-256.
# Dùng: bash scripts/pull-backup.sh
# Nơi lưu: BACKUP_PULL_DIR trong scripts/deploy.config. Không xóa bản đã tải về.
# Bản sao lưu chứa dữ liệu nhân sự nhạy cảm: cất ở nơi hạn chế người truy cập.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="$ROOT/scripts/deploy.config"
[ -f "$CONFIG" ] || { echo "Chưa có scripts/deploy.config (chép từ deploy.config.example)." >&2; exit 1; }
# shellcheck disable=SC1090
source <(tr -d '\r' < "$CONFIG")
: "${DEPLOY_HOST:?Thiếu DEPLOY_HOST}" "${DEPLOY_KEY:?Thiếu DEPLOY_KEY}" "${BACKUP_PULL_DIR:?Thiếu BACKUP_PULL_DIR}"
SSH=(ssh -n -i "$DEPLOY_KEY" -o BatchMode=yes -o ConnectTimeout=20 "$DEPLOY_HOST")

mkdir -p "$BACKUP_PULL_DIR"
NAMES="$("${SSH[@]}" 'cd ~/qlns-backups && for d in */; do [ -f "${d}manifest.txt" ] && echo "${d%/}"; done; true')"
[ -n "$NAMES" ] || { echo "Máy chủ chưa có bản sao lưu nào." >&2; exit 1; }

count=0
while read -r name; do
  [[ "$name" =~ ^(qlns|truoc-cap-nhat|truoc-khoi-phuc)-[0-9]{8}-[0-9]{6}$ ]] || continue
  [ -d "$BACKUP_PULL_DIR/$name" ] && continue
  tmp="$BACKUP_PULL_DIR/.dang-tai"
  rm -rf "$tmp"; mkdir -p "$tmp"
  "${SSH[@]}" "tar -C ~/qlns-backups -cf - '$name'" | tar -xf - -C "$tmp"
  for file in db.sql.gz storage.tar.gz; do
    expected="$(awk -v f="$file" '$1 == f { sub("SHA256=", "", $4); print $4 }' "$tmp/$name/manifest.txt")"
    actual="$(sha256sum "$tmp/$name/$file" | cut -d' ' -f1 | tr a-f A-F)"
    [ -n "$expected" ] && [ "$actual" = "$expected" ] ||
      { echo "$name/$file sai mã SHA-256, dừng." >&2; rm -rf "$tmp"; exit 1; }
  done
  mv "$tmp/$name" "$BACKUP_PULL_DIR/$name"
  rmdir "$tmp"
  echo "Đã tải $name"
  count=$((count + 1))
done <<< "$NAMES"
echo "Tải thêm $count bản. Thư mục: $BACKUP_PULL_DIR"

# Báo động nếu lịch sao lưu hằng ngày trên máy chủ đã ngừng chạy.
latest="$(grep -E '^qlns-' <<< "$NAMES" | sort | tail -n1 || true)"
limit="qlns-$(date -d '2 days ago' +%Y%m%d)-000000"
if [ -z "$latest" ] || [[ "$latest" < "$limit" ]]; then
  echo "CẢNH BÁO: không có bản sao lưu hằng ngày nào trong 2 ngày gần đây (xem ~/qlns-backups/backup.log trên máy chủ)." >&2
  exit 2
fi
