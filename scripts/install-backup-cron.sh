#!/usr/bin/env bash
# Đặt lịch sao lưu hằng ngày bằng crontab của người dùng đang chạy (không cần sudo).
# Dùng (trên máy chủ Linux): bash scripts/install-backup-cron.sh [giờ] [số_bản_giữ_lại]
# Mặc định 02:00, giữ 30 bản, ghi vào ~/qlns-backups. Chạy lại thì thay lịch cũ.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOUR="${1:-2}"
KEEP="${2:-30}"
DEST="$HOME/qlns-backups"
MARK="# qlns-backup"

mkdir -p "$DEST"
chmod 700 "$DEST"
LINE="0 $HOUR * * * umask 077 && cd '$ROOT' && flock -w 600 /tmp/qlns-maintenance.lock bash scripts/backup.sh '$DEST' $KEEP >> '$DEST/backup.log' 2>&1 $MARK"
{
  crontab -l 2>/dev/null | grep -vF "$MARK" || true
  echo "$LINE"
} | crontab -
echo "Đã đặt lịch:"
crontab -l | grep -F "$MARK"
