# Ứng dụng Quản lý bổ nhiệm

Đặc tả: [CLAUDE.md](CLAUDE.md). Hiện đã xong giai đoạn P0 (khung dự án, chưa có đăng nhập).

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

Môi trường thật: đặt `SEED_DEMO_DATA=false`.

## Kiểm tra

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```
