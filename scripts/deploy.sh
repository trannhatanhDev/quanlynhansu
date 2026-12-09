#!/usr/bin/env bash
# Đưa mã đã commit lên máy chủ thật. Chạy trên máy phát triển (Git Bash hoặc Linux).
# Dùng: bash scripts/deploy.sh [--yes] [--ref <commit>]
#   --yes   không hỏi xác nhận
#   --ref   đưa lên một commit khác HEAD (dùng khi cần quay về bản mã cũ)
# Trình tự: sao lưu máy chủ -> chép mã -> dựng lại -> kiểm tra. Lỗi ở bước nào thì dừng ở đó.
# Cấu hình ở scripts/deploy.config (xem deploy.config.example). .env và dữ liệu trên máy chủ giữ nguyên.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="$ROOT/scripts/deploy.config"
[ -f "$CONFIG" ] || { echo "Chưa có scripts/deploy.config (chép từ deploy.config.example)." >&2; exit 1; }
# shellcheck disable=SC1090
source <(tr -d '\r' < "$CONFIG")
: "${DEPLOY_HOST:?Thiếu DEPLOY_HOST}" "${DEPLOY_KEY:?Thiếu DEPLOY_KEY}" "${DEPLOY_URL:?Thiếu DEPLOY_URL}"
DEPLOY_DIR="${DEPLOY_DIR:-quanlynhansu}"

YES=0; REF=HEAD
while [ $# -gt 0 ]; do
  case "$1" in
    --yes) YES=1 ;;
    --ref) REF="${2:?--ref cần mã commit}"; shift ;;
    *) echo "Tham số lạ: $1" >&2; exit 1 ;;
  esac
  shift
done

cd "$ROOT"
COMMIT="$(git rev-parse --verify "$REF^{commit}")"
SSH=(ssh -i "$DEPLOY_KEY" -o BatchMode=yes -o ConnectTimeout=20 "$DEPLOY_HOST")

CURRENT="$("${SSH[@]}" "cat '$DEPLOY_DIR/DEPLOYED' 2>/dev/null || true")"
echo "Máy chủ      : $DEPLOY_HOST ($DEPLOY_URL)"
echo "Đang chạy    : ${CURRENT:-chưa ghi nhận}"
echo "Sẽ đưa lên   : $(git log -1 --format='%h %s' "$COMMIT")"
DIRTY="$(git status --porcelain -- . ':!samples')"
if [ -n "$DIRTY" ]; then
  echo; echo "Lưu ý: các thay đổi CHƯA commit sẽ không được đưa lên:"; echo "$DIRTY"
fi
if [ "$YES" -ne 1 ]; then
  read -r -p "Tiếp tục? Người dùng có thể bị gián đoạn vài chục giây. (c/K) " answer
  [ "$answer" = "c" ] || [ "$answer" = "C" ] || { echo "Đã hủy."; exit 0; }
fi

echo "Chép mã lên thư mục tạm..."
git archive --format=tar "$COMMIT" |
  "${SSH[@]}" 'rm -rf ~/.qlns-release && mkdir ~/.qlns-release && tar -xf - -C ~/.qlns-release'

"${SSH[@]}" "bash -s -- '$DEPLOY_DIR' '$(git rev-parse --short "$COMMIT")'" <<'REMOTE'
set -euo pipefail
DIR="$HOME/$1"; COMMIT="$2"; RELEASE="$HOME/.qlns-release"; LOG="$HOME/qlns-deploy.log"
cd "$DIR"
# Không chạy chồng lên job sao lưu hằng ngày hoặc một lần cập nhật khác.
exec 9>/tmp/qlns-maintenance.lock
flock -w 600 9 || { echo "Máy chủ đang bận sao lưu hoặc cập nhật, thử lại sau." >&2; exit 1; }

echo "Sao lưu trước khi cập nhật..."
mkdir -p "$HOME/qlns-backups" && chmod 700 "$HOME/qlns-backups"
(umask 077; PREFIX=truoc-cap-nhat bash scripts/backup.sh "$HOME/qlns-backups" 10 </dev/null)

echo "Cập nhật mã..."
caddy_before="$(cksum < deploy/Caddyfile 2>/dev/null || true)"
# P = không xóa: font, bản sao lưu, .env chỉ có trên máy chủ.
rsync -rlpc --delete --exclude=/.env --exclude=/DEPLOYED \
  --filter='P /docker/fonts/*' --filter='P /backups' "$RELEASE/" "$DIR/"
rm -rf "$RELEASE"
# Để mọi lệnh "docker compose" trên máy chủ (kể cả restore.sh) đều gồm cấu hình thật.
grep -q '^COMPOSE_FILE=' .env || printf '\nCOMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml\n' >> .env

echo "Dựng lại (có thể mất vài phút)..."
if ! docker compose up -d --build mysql api web caddy onlyoffice >"$LOG" 2>&1 </dev/null; then
  tail -n 40 "$LOG" >&2
  echo "Dựng lại thất bại. Nhật ký đầy đủ: $LOG" >&2
  exit 1
fi
[ "$caddy_before" = "$(cksum < deploy/Caddyfile)" ] || docker compose restart caddy </dev/null

port="$(sed -n 's/^WEB_PORT=\([0-9]*\).*/\1/p' .env | tail -n1)"
for _ in $(seq 1 45); do
  if curl -fsS "http://127.0.0.1:${port:-8080}/api/health" 2>/dev/null | grep -q '"status":"ok"'; then
    echo "$COMMIT $(date '+%Y-%m-%d %H:%M')" > DEPLOYED
    echo "API đã sẵn sàng."
    exit 0
  fi
  sleep 2
done
docker compose logs --tail 40 api </dev/null >&2
echo "API không sẵn sàng sau 90 giây. Xem docs/TRIEN-KHAI.md mục quay lại bản cũ." >&2
exit 1
REMOTE

echo "Kiểm tra qua địa chỉ công khai..."
curl -fsS --max-time 30 "$DEPLOY_URL/api/health"
echo
echo "Xong. Đã đưa $(git rev-parse --short "$COMMIT") lên $DEPLOY_URL"
