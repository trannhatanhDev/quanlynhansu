<#
.SYNOPSIS
  Khôi phục hệ thống Quản lý bổ nhiệm từ một bản sao lưu của backup.ps1.

.DESCRIPTION
  CẢNH BÁO: thay toàn bộ CSDL và file đính kèm hiện tại bằng nội dung bản sao lưu.
  Trước khi khôi phục, script tự sao lưu trạng thái hiện tại (tiền tố "truoc-khoi-phuc")
  để có thể quay lại nếu chọn nhầm. Trong lúc khôi phục, API và web tạm dừng.

.EXAMPLE
  .\scripts\restore.ps1 -Backup .\backups\qlns-20261207-020000
  .\scripts\restore.ps1 -Backup D:\NAS\qlns-backup\qlns-20261207-020000 -Yes
#>
param(
  [Parameter(Mandatory = $true)][string]$Backup,
  # Bỏ qua câu hỏi xác nhận (dùng khi chạy tự động).
  [switch]$Yes,
  [switch]$NoSafetyBackup,
  [string]$Project = 'qlns',
  [string]$EnvFile = ''
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$compose = @('compose', '-p', $Project)
if ($EnvFile) { $compose += @('--env-file', $EnvFile) }

function Invoke-Docker {
  & docker @args
  if ($LASTEXITCODE -ne 0) { throw "Lệnh docker thất bại: docker $($args -join ' ')" }
}
function Invoke-Compose {
  Push-Location $root
  try { & docker @compose @args; if ($LASTEXITCODE -ne 0) { throw "Lệnh docker compose thất bại: $($args -join ' ')" } } finally { Pop-Location }
}

$folder = (Resolve-Path $Backup).Path
$dbFile = Join-Path $folder 'db.sql.gz'
$storageFile = Join-Path $folder 'storage.tar.gz'
$manifest = Join-Path $folder 'manifest.txt'
foreach ($f in $dbFile, $storageFile, $manifest) {
  if (-not (Test-Path $f)) { throw "Thiếu ${f}: không phải bản sao lưu hợp lệ." }
}

# Kiểm tra toàn vẹn theo bản kê trước khi đụng tới dữ liệu hiện tại.
$checked = 0
foreach ($line in Get-Content $manifest) {
  if ($line -match '^(db\.sql\.gz|storage\.tar\.gz)\s+\d+ byte\s+SHA256=([0-9A-Fa-f]+)$') {
    $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $folder $Matches[1])).Hash
    if ($actual -ne $Matches[2]) { throw "$($Matches[1]) bị sai mã SHA-256: bản sao lưu hỏng, không khôi phục." }
    $checked++
  }
}
if ($checked -ne 2) { throw 'Bản kê thiếu mã SHA-256 của hai file: không khôi phục.' }
Write-Host "Bản sao lưu hợp lệ: $folder"
Get-Content $manifest | Select-Object -First 2 | ForEach-Object { Write-Host "  $_" }

if (-not $Yes) {
  Write-Host ''
  Write-Host 'CẢNH BÁO: toàn bộ dữ liệu hiện tại sẽ bị thay bằng bản sao lưu này.' -ForegroundColor Yellow
  $answer = Read-Host 'Gõ KHOI PHUC để tiếp tục'
  if ($answer -ne 'KHOI PHUC') { Write-Host 'Đã hủy, không thay đổi gì.'; return }
}

Push-Location $root
try { $mysql = "$((& docker @compose ps -q mysql) | Select-Object -First 1)".Trim() } finally { Pop-Location }
if (-not $mysql) { throw "MySQL không chạy (dự án $Project)." }

# Bản sao lưu phải đọc được từ trong container TRƯỚC khi dừng hệ thống hay xoá gì.
try {
  Invoke-Compose run --rm --no-deps -v "${folder}:/backup:ro" --entrypoint sh api -c 'gzip -t /backup/db.sql.gz && tar -tzf /backup/storage.tar.gz >/dev/null'
} catch { throw 'Không đọc được bản sao lưu từ Docker: không khôi phục, dữ liệu hiện tại giữ nguyên.' }

$safetyDir = ''
if (-not $NoSafetyBackup) {
  Write-Host 'Sao lưu trạng thái hiện tại trước khi khôi phục...'
  $safetyArgs = @{ OutDir = (Split-Path $folder -Parent); Keep = 0; Project = $Project; Prefix = 'truoc-khoi-phuc' }
  if ($EnvFile) { $safetyArgs.EnvFile = $EnvFile }
  $safetyDir = & (Join-Path $PSScriptRoot 'backup.ps1') @safetyArgs | Select-Object -Last 1
}

try {
  Write-Host 'Tạm dừng API và web...'
  Invoke-Compose stop web api

  Write-Host 'Khôi phục CSDL...'
  Invoke-Docker cp $dbFile "${mysql}:/tmp/qlns-restore.sql.gz"
  Invoke-Docker exec $mysql sh -c 'gunzip -c /tmp/qlns-restore.sql.gz | MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot --default-character-set=utf8mb4; code=$?; rm -f /tmp/qlns-restore.sql.gz; exit $code'

  Write-Host 'Khôi phục file đính kèm...'
  # Chạy bằng image của API (đã có tar) với volume lưu trữ, khi API đang dừng.
  Invoke-Compose run --rm --no-deps -v "${folder}:/backup:ro" --entrypoint sh api -c 'find /app/storage -mindepth 1 -delete && tar -xzf /backup/storage.tar.gz -C /app/storage'

  Write-Host 'Khởi động lại...'
  Invoke-Compose up -d api web
} catch {
  Write-Host 'KHÔI PHỤC CHƯA XONG: dữ liệu có thể đang dở dang, API và web đang dừng.' -ForegroundColor Red
  if ($safetyDir) {
    Write-Host 'Sửa nguyên nhân rồi chạy lại kèm -NoSafetyBackup, hoặc quay về trạng thái trước đó bằng:'
    Write-Host "  .\scripts\restore.ps1 -Backup '$safetyDir' -NoSafetyBackup"
  }
  throw
}
Start-Sleep -Seconds 8
Write-Host 'Xong. Hãy đăng nhập và kiểm tra dữ liệu.'
