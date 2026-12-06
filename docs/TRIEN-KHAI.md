# Hướng dẫn triển khai

Dành cho người quản trị hệ thống. Ứng dụng chạy bằng Docker Compose gồm: `mysql` (CSDL), `api` (máy chủ ứng dụng, có LibreOffice để chuyển PDF/A), `web` (nginx phục vụ giao diện, chuyển tiếp `/api`). Dữ liệu nằm ở hai volume: `mysql_data` (CSDL) và `storage_data` (file đính kèm, văn bản đã sinh, mẫu).

## 1. Yêu cầu máy chủ

- Windows hoặc Linux có Docker (Docker Desktop hoặc Docker Engine) và Docker Compose v2.
- RAM từ 4 GB (LibreOffice chuyển PDF/A khá tốn bộ nhớ), ổ đĩa trống từ 20 GB và đủ chỗ cho bản sao lưu.
- Chỉ đặt trong **mạng nội bộ hoặc VPN**; không mở ra internet.
- Font Times New Roman (văn bản hành chính) có bản quyền nên không nằm trong mã nguồn: chép các file `.ttf` vào `docker/fonts/` trước khi build (xem `docker/fonts/README.md`). Thiếu font, PDF/A dùng font thay thế.

## 2. Cài đặt lần đầu

1. Lấy mã nguồn về thư mục triển khai, ví dụ `D:\quanlynhansu` hoặc `/opt/quanlynhansu`.
2. Tạo file `.env` từ `.env.example`:
   - Đặt `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD` là chuỗi **dài, ngẫu nhiên, chỉ chữ và số** (từ 24 ký tự). Ví dụ tạo nhanh:
     - Linux: `openssl rand -hex 16`
     - PowerShell: `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 24 | % {[char]$_})`
   - `WEB_BIND=127.0.0.1` nếu có reverse proxy cùng máy; `WEB_BIND=0.0.0.0` để máy khác trong mạng nội bộ truy cập trực tiếp.
   - `WEB_PORT` (mặc định 8080).
   - `COOKIE_SECURE=true` **chỉ khi** truy cập qua HTTPS (xem mục 3); để `true` mà dùng HTTP thì không đăng nhập được.
   - Các dòng `DATABASE_URL`, `SHADOW_DATABASE_URL`, `API_PORT`, `STORAGE_DIR`, `SEED_*` chỉ dùng khi chạy API ngoài Docker; Docker Compose tự dựng chuỗi kết nối.
   - File `.env` chứa bí mật: chỉ người quản trị đọc được, **không commit, không gửi qua email**. Cất một bản ở nơi an toàn (bản sao lưu không chứa file này).
3. Dựng hệ thống (không chạy `mailpit`, đó là máy chủ thư giả để phát triển):
   ```bash
   docker compose up -d --build mysql api web
   docker compose ps          # mysql phải "healthy"
   ```
   API tự áp dụng migration CSDL khi khởi động. Kiểm tra: `http://<máy chủ>:<WEB_PORT>/api/health` trả `{"status":"ok","database":"up"}`.
4. Tạo dữ liệu khởi tạo và tài khoản quản trị (chạy ngay trong container, không cần cài Node trên máy chủ):
   ```bash
   docker compose run --rm --no-deps -e SEED_ADMIN_PASSWORD='<mật khẩu tạm, từ 10 ký tự>' -e SEED_DEMO_DATA=false api node_modules/.bin/tsx prisma/seed.ts
   ```
   - `SEED_DEMO_DATA=false` là bắt buộc ở môi trường thật (không tạo dữ liệu giả).
   - Chạy lại lệnh này không ghi đè dữ liệu và không đổi mật khẩu tài khoản đã có.
5. Đăng nhập bằng `admin` và mật khẩu tạm, hệ thống bắt đổi mật khẩu ngay.
6. Cấu hình ban đầu (Quản trị), theo thứ tự:
   1. Tạo **một tài khoản quản trị thứ hai** để dự phòng (hệ thống không cho khóa quản trị viên cuối cùng).
   2. Đơn vị (cây đơn vị), danh mục chức vụ, trình độ, loại hội nghị, nhiệm kỳ quy hoạch.
   3. Người dùng: tạo Lãnh đạo, Chuyên viên, gán đơn vị phụ trách và quyền.
   4. Cấu hình: người ký mặc định, mức cảnh báo, ngày nghỉ lễ.
   5. Mẫu văn bản: import mẫu thật cho `CV01`, `TT02`, `TT03`, `KH04`, `BB05_HN`, `BB05_KP`, `TH05`, `TT06`, `TT07`, `QD08` (mẫu trong `samples/` chỉ để thử).
7. **Nhập thử một lô nhỏ** bằng Excel (có bước xem trước báo lỗi từng dòng), kiểm tra danh sách, cảnh báo, rồi mới nhập hàng loạt.
8. **Đặt lịch sao lưu hằng ngày** (mục 5) trước khi nhập nhiều dữ liệu thật.

## 3. HTTPS

Container `web` chỉ phục vụ HTTP. Để dùng HTTPS, đặt một reverse proxy (nginx, Caddy, IIS…) phía trước, chuyển tiếp mọi đường dẫn tới `http://127.0.0.1:<WEB_PORT>` và giữ nguyên các header `Host`, `X-Forwarded-For`, `X-Forwarded-Proto`. Sau đó:

- đặt `WEB_BIND=127.0.0.1`, `COOKIE_SECURE=true` trong `.env`;
- áp dụng: `docker compose up -d api web`.

Cho phép tải lên tới 205 MB mỗi yêu cầu (tối đa 10 file, mỗi file 20 MB) trên reverse proxy.

## 4. Cập nhật phiên bản

```bash
# 1. Sao lưu trước (mục 5)
./scripts/backup.sh          # hoặc .\scripts\backup.ps1 trên Windows
# 2. Lấy mã mới và dựng lại
git pull
docker compose up -d --build mysql api web
# 3. Kiểm tra
docker compose ps
curl http://localhost:8080/api/health
docker compose logs --tail 50 api      # thấy "Applying migration ..." nếu có migration mới
```

- Migration chạy tự động và **không quay lui được**. Nếu bản mới lỗi, khôi phục bản sao lưu vừa tạo (mục 5) rồi `git checkout` về bản cũ và dựng lại.
- Người đang dùng bị gián đoạn vài chục giây khi API khởi động lại: nên cập nhật ngoài giờ.

## 5. Sao lưu và khôi phục

Chi tiết ở [README.md](../README.md#sao-lưu-và-khôi-phục). Tóm tắt:

- `scripts/backup.ps1` (Windows) hoặc `scripts/backup.sh` (Linux): sao lưu CSDL và file đính kèm cùng thời điểm, kèm mã SHA-256.
- `scripts/restore.ps1` / `restore.sh`: khôi phục sau khi kiểm tra SHA-256, tự sao lưu trạng thái hiện tại trước.
- Đặt lịch hằng ngày (Windows `schtasks`, Linux `cron`) và ghi ra **ổ khác hoặc NAS**, không để cùng ổ với dữ liệu.
- **Thử khôi phục định kỳ** (mỗi quý) trên một máy thử.
- Cất riêng: file `.env`, font Times New Roman.

## 6. Giám sát và nhật ký

- Sức khỏe: `GET /api/health`; `docker compose ps`; `docker compose logs -f api`.
- Job cảnh báo hết nhiệm kỳ chạy khi API khởi động rồi mỗi 6 giờ; lỗi được ghi trong log của `api` (dòng "Job cảnh báo lỗi").
- **Nhật ký hệ thống** (Quản trị → Nhật ký hệ thống, quyền `Xem nhật ký hệ thống`, mặc định chỉ ADMIN): ai làm gì, lúc nào, từ IP nào. Ghi đăng nhập (kể cả sai mật khẩu), đăng xuất, đổi mật khẩu, thay đổi tài khoản và quyền, thêm, sửa hồ sơ, tải file, nhập, xuất Excel, thao tác từng bước quy trình, xem quy hoạch. Chỉ đọc, không sửa hay xóa được qua ứng dụng. Mật khẩu, mã băm, token và số CCCD không bao giờ được ghi vào nhật ký. Xuất nhật ký ra Excel cũng được ghi lại.
- Nên xem nhật ký định kỳ, chú ý nhiều lần đăng nhập sai, tải file hàng loạt, thay đổi quyền.
- Nhật ký hiện giữ vô thời hạn. Với dữ liệu lớn, theo dõi dung lượng ổ đĩa.

## 7. Danh sách kiểm tra bảo mật trước khi dùng thật

- [ ] `.env` có mật khẩu mạnh, không nằm trong git, quyền đọc hạn chế.
- [ ] `SEED_DEMO_DATA=false`; không còn tài khoản mẫu (`truongphong`, `chuyenvien` mật khẩu mặc định).
- [ ] Mọi tài khoản đã đổi mật khẩu lần đầu; có ít nhất hai tài khoản quản trị.
- [ ] Chỉ truy cập trong mạng nội bộ/VPN; cổng MySQL không mở ra ngoài (mặc định chỉ lắng nghe `127.0.0.1`).
- [ ] Dùng HTTPS nếu truy cập qua mạng; `COOKIE_SECURE=true`.
- [ ] Phân quyền đúng: Chuyên viên chỉ thấy hồ sơ thuộc đơn vị phụ trách; quyền xem, sửa quy hoạch chỉ cấp cho người cần.
- [ ] Đã đặt lịch sao lưu, bản sao lưu nằm ở nơi khác và được bảo vệ; đã thử khôi phục thành công.
- [ ] Hệ điều hành và Docker được cập nhật bản vá.
- [ ] Các con số quy định (tuổi nghỉ hưu, hạn bước 1, mức cảnh báo, mẫu số tỷ lệ phiếu…) đã đối chiếu văn bản hiện hành.

## 8. Xử lý sự cố thường gặp

| Hiện tượng                              | Cách xử lý                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Không đăng nhập được, sau khi bật HTTPS | Kiểm tra reverse proxy giữ `X-Forwarded-Proto` và `COOKIE_SECURE=true`; dùng HTTP thì phải để `false`.                                                        |
| Khóa tài khoản sau 5 lần sai            | Tự mở sau 15 phút, hoặc quản trị viên đặt lại mật khẩu.                                                                                                       |
| `api` khởi động lại liên tục            | `docker compose logs api`: thường do mật khẩu MySQL trong `.env` không khớp volume đã tạo (đổi mật khẩu sau khi đã khởi tạo không có tác dụng với volume cũ). |
| PDF/A lỗi hoặc rất chậm                 | Kiểm tra RAM, log `api`; thiếu font thì chép font vào `docker/fonts/` và build lại `api`.                                                                     |
| Hết dung lượng đĩa                      | Dọn bản sao lưu cũ (`-Keep`), `docker system prune` (cẩn thận, không dùng `-v`).                                                                              |
| Mất dữ liệu                             | Khôi phục từ bản sao lưu gần nhất (mục 5). **Không bao giờ chạy `docker compose down -v` trên hệ thống thật** vì lệnh này xóa volume dữ liệu.                 |

## 9. Giới hạn hiện tại

- Chưa có email báo cáo cho Lãnh đạo (P6c) và quản lý quy hoạch đầy đủ theo nhiệm kỳ (P6b).
- Mục "Bổ nhiệm mới" mới là chỗ giữ chỗ.
- Mẫu văn bản `samples/` là mẫu giả; nội dung và thể thức do đơn vị cung cấp.
