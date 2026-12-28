# Ứng dụng Quản lý bổ nhiệm

Đặc tả: [CLAUDE.md](CLAUDE.md). Đã có: khung dự án (P0); đăng nhập, phân quyền, đơn vị, danh mục chức vụ, hồ sơ cá nhân,
minh chứng, nhập/xuất Excel (P1); quản lý mẫu và sinh văn bản (P2);
quy trình bổ nhiệm lại 8 bước, hội nghị và phiếu (P3–P5); cảnh báo, dashboard, timeline (P6); quy hoạch (P6b);
email báo cáo (P6c); bổ nhiệm mới 7 bước (P8); nhật ký hệ thống, sao lưu (P7).

Triển khai lên máy chủ thật: xem [docs/TRIEN-KHAI.md](docs/TRIEN-KHAI.md).

## Yêu cầu

- Node.js 24, pnpm 10 (`npm i -g pnpm@10`)
- Docker Desktop

## Chuẩn bị

1. Sao chép `.env.example` thành `.env`, điền các mật khẩu (chỉ dùng chữ và số) và thay
   `MAT_KHAU` trong hai chuỗi kết nối bằng `MYSQL_PASSWORD`.
2. `pnpm install`

## Chạy khi phát triển

```bash
docker compose up -d --wait mysql mailpit
pnpm db:deploy    # áp dụng migration
pnpm db:seed      # tạo dữ liệu khởi tạo, chạy lại được
pnpm dev          # API cổng 3000, web http://localhost:5173
```

Mailpit (máy chủ thư giả): http://localhost:8025

Khi đổi `prisma/schema.prisma`: `pnpm db:migrate --name <ten>` rồi `pnpm db:generate`.

## Chạy toàn bộ bằng Docker

```bash
docker compose up -d --build    # web http://localhost:8080
```

API tự áp dụng migration khi khởi động. Seed chạy từ máy chủ bằng `pnpm db:seed`.

## Tài khoản seed

| Tài khoản                                                   | Mật khẩu              |
| ----------------------------------------------------------- | --------------------- |
| `admin`                                                     | `SEED_ADMIN_PASSWORD` |
| `truongphong`, `chuyenvien` (chỉ khi `SEED_DEMO_DATA=true`) | `SEED_USER_PASSWORD`  |

Mọi tài khoản phải đổi mật khẩu ở lần đăng nhập đầu. Sai mật khẩu 5 lần từ một địa chỉ IP thì tài khoản đó bị chặn 15 phút ở địa chỉ ấy; nơi khác vẫn đăng nhập được.
Lãnh đạo, Chuyên viên chỉ thấy hồ sơ thuộc đơn vị phụ trách (gồm đơn vị con).

Môi trường thật: đặt `SEED_DEMO_DATA=false`.

## Mẫu văn bản

Import tại **Quản trị → Mẫu văn bản** (mẫu phát triển: `samples/CV01.docx`).

- Trường viết dạng `{ho_ten}` (chữ thường không dấu, số, dấu _). Bảng lặp: `{#ds}...{/ds}`;
  trong Excel phải mở và đóng trên cùng một dòng.
- Trường ngoài từ điển được báo để đặt nhãn, kiểu; người tạo văn bản nhập tay.
- Bảng lặp dùng ở bước hội nghị, dữ liệu do hệ thống điền (xem CLAUDE.md mục 6).
- Mẫu Excel: chưa tự dịch định dạng có điều kiện, vùng đặt tên và công thức sang sheet khác
  khi chèn dòng.

Tạo văn bản tại trang chi tiết hồ sơ, mục **Văn bản đã tạo**.

## Kiểm tra

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm test:db    # test tích hợp, cần MySQL đang chạy; tạo lại CSDL qlns_test, qlns_test_regression mỗi lần
bash scripts/tests/backup.test.sh   # script sao lưu (không cần Docker)
bash scripts/tests/restore.test.sh  # script khôi phục (không cần Docker)
bash scripts/tests/proxy.test.sh    # nginx giữ đúng HTTPS sau Caddy (cần Docker)
```

## PDF/A để trình ký số

Mỗi văn bản đã tạo có nút **Chuyển PDF/A**, sau đó **Xem trước** và **Tải PDF/A** để trình ký số ở hệ thống khác.

- Chuyển bằng LibreOffice (không giao diện), ra PDF/A-2b; mỗi văn bản chuyển một lần, lần sau dùng lại bản đã chuyển.
- Docker đã cài sẵn LibreOffice. Font Times New Roman có bản quyền nên không nằm trong git: chép
  `times.ttf`, `timesbd.ttf`, `timesi.ttf`, `timesbi.ttf` vào `docker/fonts/` rồi build lại image API
  (xem `docker/fonts/README.md`). Thiếu font thì dùng Liberation Serif thay thế, nét chữ hơi khác.
- Chạy API trên máy (không Docker): cài LibreOffice và đặt `SOFFICE_PATH` nếu `soffice` không có trong PATH.
  Thiếu LibreOffice thì chỉ nút chuyển báo lỗi, các chức năng khác vẫn chạy.

## Sao lưu và khôi phục

Dữ liệu nằm trong hai volume Docker: CSDL MySQL (`mysql_data`) và file đính kèm, văn bản đã sinh, mẫu (`storage_data`). Hai script dưới đây sao lưu cả hai theo cùng một thời điểm.

**Sao lưu** (Windows PowerShell; trên Linux dùng `./scripts/backup.sh`):

```powershell
.\scripts\backup.ps1                                   # ra thư mục backups\, giữ 14 bản gần nhất
.\scripts\backup.ps1 -OutDir D:\NAS\qlns-backup -Keep 30
```

Mỗi bản là một thư mục `qlns-YYYYMMDD-HHMMSS` gồm `db.sql.gz`, `storage.tar.gz`, `manifest.txt` (kích thước và mã SHA-256). Bản dở dang tự bị xóa, không để lại bản hỏng trông như hợp lệ.

**Khôi phục** (thay toàn bộ dữ liệu hiện tại):

```powershell
.\scripts\restore.ps1 -Backup .\backups\qlns-20261207-020000
```

- Kiểm tra mã SHA-256 và đọc thử bản sao lưu từ trong Docker trước; sai hoặc không đọc được thì từ chối, không đụng tới dữ liệu.
- Hỏi xác nhận (gõ `KHOI PHUC`); thêm `-Yes` khi chạy tự động.
- Tự sao lưu trạng thái hiện tại thành `truoc-khoi-phuc-*` để quay lại nếu chọn nhầm (tắt bằng `-NoSafetyBackup`).
- Tạm dừng API, web trong lúc khôi phục rồi khởi động lại. Nên khôi phục khi không ai đang dùng.
- Lỗi giữa chừng thì script dừng, in sẵn lệnh quay về trạng thái trước đó. Chạy lại phải kèm `-NoSafetyBackup` (Linux: `--no-safety-backup`) vì API đang dừng.

**Sao lưu tự động hằng ngày.** Windows (chạy 02:00, giữ 30 bản; sửa đường dẫn cho đúng máy):

```powershell
schtasks /Create /TN "QLNS backup" /SC DAILY /ST 02:00 /TR "powershell -NoProfile -ExecutionPolicy Bypass -File D:\quanlynhansu\scripts\backup.ps1 -OutDir D:\NAS\qlns-backup -Keep 30"
```

Linux (cron): `0 2 * * * /đường/dẫn/quanlynhansu/scripts/backup.sh /mnt/backup/qlns 30`

**Lưu ý an toàn**

- Bản sao lưu chứa dữ liệu nhân sự nhạy cảm: đặt ở nơi chỉ người được phép truy cập, mã hóa ổ đĩa nếu có thể, không commit lên git (`backups/` đã được bỏ qua).
- Sao lưu cùng máy chủ không đủ chống hỏng ổ cứng: chép định kỳ sang NAS hoặc máy khác.
- **Thử khôi phục định kỳ** (ví dụ mỗi quý) trên một máy thử: `restore.ps1 -Project <tên dự án thử> -EnvFile <file .env của dự án thử>`.
- Bộ script không sao lưu file `.env` (chứa bí mật) và font Times New Roman trong `docker/fonts/`: tự cất riêng.
