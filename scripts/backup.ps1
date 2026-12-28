<#
.SYNOPSIS
  Sao lưu CSDL MySQL và thư mục file đính kèm của hệ thống Quản lý bổ nhiệm.

.DESCRIPTION
  Tạo thư mục <OutDir>\qlns-YYYYMMDD-HHMMSS gồm:
    db.sql.gz       toàn bộ CSDL (mysqldump, nhất quán, có lệnh xóa CSDL cũ khi khôi phục)
    storage.tar.gz  file đính kèm, file văn bản đã sinh, mẫu văn bản
    manifest.txt    thời điểm, kích thước, mã SHA-256 để kiểm tra khi khôi phục
  Sao lưu chứa dữ liệu nhân sự nhạy cảm: cất ở nơi chỉ người được phép truy cập, đừng commit lên git.

.EXAMPLE
  .\scripts\backup.ps1
  .\scripts\backup.ps1 -OutDir D:\NAS\qlns-backup -Keep 30
#>
param(
  [string]$OutDir = (Join-Path $PSScriptRoot '..\backups'),
  # Số bản sao lưu giữ lại; các bản cũ hơn bị xóa. 0 = giữ tất cả.
  [int]$Keep = 14,
  [string]$Project = 'qlns',
  [string]$EnvFile = '',
  [string]$Prefix = 'qlns'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$compose = @('compose', '-p', $Project)
if ($EnvFile) { $compose += @('--env-file', $EnvFile) }

function Invoke-Docker {
  & docker @args
  if ($LASTEXITCODE -ne 0) { throw "Lệnh docker thất bại: docker $($args -join ' ')" }
}
function Get-ContainerId($service) {
  Push-Location $root
  try { $id = (& docker @compose ps -q $service) | Select-Object -First 1 } finally { Pop-Location }
  if (-not $id) { throw "Không thấy dịch vụ '$service' đang chạy (dự án '$Project'). Hãy chạy 'docker compose up -d' trước." }
  return $id.Trim()
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$target = Join-Path (Resolve-Path $OutDir).Path "$Prefix-$stamp"
New-Item -ItemType Directory -Force -Path $target | Out-Null

try {
  $mysql = Get-ContainerId 'mysql'
  $api = Get-ContainerId 'api'

  Write-Host '1/3 Sao lưu CSDL...'
  # Chạy trong container để không qua pipe PowerShell (làm hỏng dữ liệu nhị phân, tiếng Việt).
  # Ghi ra file rồi mới nén: nối thẳng qua pipe thì lỗi của mysqldump bị che mất. Dòng cuối
  # "Dump completed" chỉ có khi mysqldump chạy trọn vẹn.
  Invoke-Docker exec $mysql sh -c 'umask 077; MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysqldump -uroot --single-transaction --routines --triggers --add-drop-database --default-character-set=utf8mb4 --databases $MYSQL_DATABASE > /tmp/qlns-db.sql && tail -n 1 /tmp/qlns-db.sql | grep -q Dump.completed && gzip -c /tmp/qlns-db.sql > /tmp/qlns-db.sql.gz && gzip -t /tmp/qlns-db.sql.gz; code=$?; rm -f /tmp/qlns-db.sql; exit $code'
  Invoke-Docker cp "${mysql}:/tmp/qlns-db.sql.gz" (Join-Path $target 'db.sql.gz')
  Invoke-Docker exec $mysql rm -f /tmp/qlns-db.sql.gz

  Write-Host '2/3 Sao lưu file đính kèm...'
  Invoke-Docker exec $api sh -c 'tar -czf /tmp/qlns-storage.tar.gz -C /app/storage . && gzip -t /tmp/qlns-storage.tar.gz'
  Invoke-Docker cp "${api}:/tmp/qlns-storage.tar.gz" (Join-Path $target 'storage.tar.gz')
  Invoke-Docker exec $api rm -f /tmp/qlns-storage.tar.gz

  Write-Host '3/3 Ghi bản kê...'
  $lines = @("Sao luu he thong Quan ly bo nhiem", "Thoi diem: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')", "Du an Docker: $Project")
  foreach ($name in 'db.sql.gz', 'storage.tar.gz') {
    $file = Get-Item (Join-Path $target $name)
    if ($file.Length -le 20) { throw "File $name rỗng, sao lưu không hợp lệ." }
    $hash = (Get-FileHash -Algorithm SHA256 $file.FullName).Hash
    $lines += "$name  $($file.Length) byte  SHA256=$hash"
  }
  [IO.File]::WriteAllLines((Join-Path $target 'manifest.txt'), $lines)
}
catch {
  # Không để lại bản sao lưu dở dang trông như hợp lệ.
  Remove-Item -Recurse -Force $target -ErrorAction SilentlyContinue
  throw
}

if ($Keep -gt 0) {
  Get-ChildItem $OutDir -Directory -Filter "$Prefix-*" |
    Where-Object { $_.Name -match "^$Prefix-\d{8}-\d{6}$" } |
    Sort-Object Name -Descending | Select-Object -Skip $Keep |
    ForEach-Object { Write-Host "Xóa bản cũ: $($_.Name)"; Remove-Item -Recurse -Force $_.FullName }
}

Write-Host "Xong. Bản sao lưu: $target"
Write-Output $target
