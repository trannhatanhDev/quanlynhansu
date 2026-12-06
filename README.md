# Ứng dụng Quản lý bổ nhiệm

Đặc tả: [CLAUDE.md](CLAUDE.md). Đã có: khung dự án (P0); đăng nhập, phân quyền, đơn vị, danh mục chức vụ, hồ sơ cá nhân,
minh chứng, nhập/xuất Excel (P1); quản lý mẫu và sinh văn bản (P2);
quy trình bổ nhiệm lại bước 1–4 (P3).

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

Mọi tài khoản phải đổi mật khẩu ở lần đăng nhập đầu. Sai mật khẩu 5 lần thì khoá 15 phút.
Lãnh đạo, Chuyên viên chỉ thấy hồ sơ thuộc đơn vị phụ trách (gồm đơn vị con).

Môi trường thật: đặt `SEED_DEMO_DATA=false`.

## Mẫu văn bản

Import tại **Quản trị → Mẫu văn bản** (mẫu phát triển: `samples/CV01.docx`).

- Trường viết dạng `{ho_ten}` (chữ thường không dấu, số, dấu _). Bảng lặp: `{#ds}...{/ds}`;
  trong Excel phải mở và đóng trên cùng một dòng.
- Trường ngoài từ điển được báo để đặt nhãn, kiểu; người tạo văn bản nhập tay.
- Dữ liệu cho bảng lặp sẽ có ở P4.
- Mẫu Excel: chưa tự dịch định dạng có điều kiện, vùng đặt tên và công thức sang sheet khác
  khi chèn dòng.

Tạo văn bản tại trang chi tiết hồ sơ, mục **Văn bản đã tạo**.

## Kiểm tra

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm test:db    # test tích hợp, cần MySQL đang chạy; tạo lại CSDL qlns_test mỗi lần
```

## PDF/A để trình ký số

Mỗi văn bản đã tạo có nút **Chuyển PDF/A**, sau đó **Xem trước** và **Tải PDF/A** để trình ký số ở hệ thống khác.

- Chuyển bằng LibreOffice (không giao diện), ra PDF/A-2b; mỗi văn bản chuyển một lần, lần sau dùng lại bản đã chuyển.
- Docker đã cài sẵn LibreOffice. Font Times New Roman có bản quyền nên không nằm trong git: chép
  `times.ttf`, `timesbd.ttf`, `timesi.ttf`, `timesbi.ttf` vào `docker/fonts/` rồi build lại image API
  (xem `docker/fonts/README.md`). Thiếu font thì dùng Liberation Serif thay thế, nét chữ hơi khác.
- Chạy API trên máy (không Docker): cài LibreOffice và đặt `SOFFICE_PATH` nếu `soffice` không có trong PATH.
  Thiếu LibreOffice thì chỉ nút chuyển báo lỗi, các chức năng khác vẫn chạy.
