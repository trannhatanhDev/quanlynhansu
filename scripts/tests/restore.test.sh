#!/usr/bin/env bash
# Kiểm tra restore.sh: bản sao lưu hỏng thì không dừng hệ thống, không xoá gì; lỗi giữa chừng thì
# báo rõ và in lệnh quay lại. Dùng docker giả nên không cần Docker. Chạy: bash scripts/tests/restore.test.sh
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"

cat > "$WORK/bin/docker" <<'SH'
#!/usr/bin/env bash
# Ghi lại các lệnh làm thay đổi hệ thống; đọc bản sao lưu thật, không xoá gì.
last="${@: -1}"
case "$*" in
  *" ps -q "*) echo "$last" ;;
  *" stop web api") echo stop >> "$CALLS" ;;
  *" up -d api web") echo up >> "$CALLS" ;;
  *"--entrypoint sh api -c "*)
    case "$last" in
      *-delete*) echo files >> "$CALLS"; [ "$MODE" != files-error ] ;;
      *) sh -c "${last//\/backup\//$BACKUP_DIR/}" ;;
    esac ;;
  cp*) ;;
  exec*mysql*) echo db >> "$CALLS"; [ "$MODE" != db-error ] ;;
esac
SH
chmod +x "$WORK/bin/docker"

make_backup() { # thư mục
  mkdir -p "$1/src"
  echo "tệp" > "$1/src/a.txt"
  echo "-- Dump completed" | gzip -c > "$1/db.sql.gz"
  tar -czf "$1/storage.tar.gz" -C "$1/src" .
}
manifest() { # thư mục
  { echo "Sao luu"; echo "Thoi diem"
    for f in db.sql.gz storage.tar.gz; do
      echo "$f  $(wc -c < "$1/$f" | tr -d ' ') byte  SHA256=$(sha256sum "$1/$f" | cut -d' ' -f1 | tr a-f A-F)"
    done; } > "$1/manifest.txt"
}

failed=0
check() { # tên, bản sao lưu, chế độ, mã thoát mong đợi, các lệnh mong đợi, chuỗi phải có trong thông báo
  local code=0 calls
  : > "$WORK/calls"
  PATH="$WORK/bin:$PATH" CALLS="$WORK/calls" MODE="$3" BACKUP_DIR="$WORK/$2" \
    bash "$ROOT/scripts/restore.sh" "$WORK/$2" --yes --no-safety-backup >"$WORK/log" 2>&1 || code=1
  calls="$(paste -sd' ' "$WORK/calls")"
  if [ "$code" = "$4" ] && [ "$calls" = "$5" ] && grep -q "$6" "$WORK/log"; then echo "ĐẠT  $1"
  else echo "LỖI  $1 (mã thoát $code, lệnh: $calls)"; cat "$WORK/log"; failed=1; fi
}

make_backup "$WORK/tot"; manifest "$WORK/tot"
make_backup "$WORK/cut"; head -c 60 "$WORK/tot/storage.tar.gz" > "$WORK/cut/storage.tar.gz"; manifest "$WORK/cut"
make_backup "$WORK/sai-ma"; manifest "$WORK/sai-ma"; echo x >> "$WORK/sai-ma/db.sql.gz"
make_backup "$WORK/thieu-ma"; printf 'Sao luu\nThoi diem\n' > "$WORK/thieu-ma/manifest.txt"
make_backup "$WORK/crlf"; manifest "$WORK/crlf"; sed -i 's/$/\r/' "$WORK/crlf/manifest.txt"

check "khôi phục trọn vẹn" tot ok 0 "stop db files up" "Xong"
check "bản kê tạo trên Windows (CRLF)" crlf ok 0 "stop db files up" "Xong"
check "file đính kèm bị cắt cụt: không đụng dữ liệu" cut ok 1 "" "dữ liệu hiện tại giữ nguyên"
check "sai mã SHA-256: không đụng dữ liệu" sai-ma ok 1 "" "sai mã SHA-256"
check "bản kê thiếu mã: không đụng dữ liệu" thieu-ma ok 1 "" "thiếu mã SHA-256"
check "lỗi khi nạp CSDL: dừng, không xoá file" tot db-error 1 "stop db" "KHÔI PHỤC CHƯA XONG"
check "lỗi khi chép file: báo chưa xong" tot files-error 1 "stop db files" "KHÔI PHỤC CHƯA XONG"
exit $failed
