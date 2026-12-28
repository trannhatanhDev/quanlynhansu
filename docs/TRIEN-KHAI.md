# Hướng dẫn triển khai

Dành cho người quản trị hệ thống. Ứng dụng chạy bằng Docker Compose gồm: `mysql` (CSDL), `api` (máy chủ ứng dụng, có LibreOffice để chuyển PDF/A), `web` (nginx phục vụ giao diện, chuyển tiếp `/api`). Dữ liệu nằm ở hai volume: `mysql_data` (CSDL) và `storage_data` (file đính kèm, văn bản đã sinh, mẫu).

## 1. Yêu cầu máy chủ

- Windows hoặc Linux có Docker (Docker Desktop hoặc Docker Engine) và Docker Compose v2.
- RAM từ 4 GB (LibreOffice chuyển PDF/A khá tốn bộ nhớ), ổ đĩa trống từ 20 GB và đủ chỗ cho bản sao lưu.
- Nên đặt trong **mạng nội bộ hoặc VPN**. Nếu bắt buộc mở ra internet (có tên miền) thì phải dùng HTTPS (mục 3) và làm đủ mục 7.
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

Container `web` chỉ phục vụ HTTP. Máy chủ Linux có tên miền công khai dùng sẵn cấu hình Caddy (`docker-compose.prod.yml`, `deploy/Caddyfile`): Caddy tự xin và gia hạn chứng chỉ Let's Encrypt, chuyển HTTP sang HTTPS.

1. Trỏ bản ghi A của tên miền về IP máy chủ; mở cổng 80 và 443 (ngoài ra chỉ mở cổng SSH).
2. Thêm vào `.env`:
   ```
   APP_DOMAIN=<tên miền, không có https://>
   COOKIE_SECURE=true
   WEB_BIND=127.0.0.1
   COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
   ```
   `COMPOSE_FILE` làm cho mọi lệnh `docker compose` trong thư mục này (kể cả `restore.sh`) đều gồm cấu hình máy chủ thật.
3. Dựng: `docker compose up -d --build mysql api web caddy onlyoffice`. Trước đó thêm vào `.env` khóa `ONLYOFFICE_JWT_SECRET` (chuỗi ngẫu nhiên, vd. `openssl rand -hex 32`); thiếu khóa thì không dựng được. Máy chủ cần thêm khoảng 1 GB RAM và 3 GB ổ đĩa cho trình soạn thảo Word.
4. Kiểm tra: `https://<tên miền>/api/health`. Nếu chưa có chứng chỉ, xem `docker compose logs caddy`.

Chứng chỉ nằm ở volume `caddy_data`. Mạng nội bộ không có tên miền công khai thì dùng reverse proxy khác (nginx, IIS…) chuyển tiếp tới `http://127.0.0.1:<WEB_PORT>`, giữ các header `Host`, `X-Forwarded-For`, `X-Forwarded-Proto`, cho phép tải lên tới 205 MB, và đặt `COOKIE_SECURE=true`.

`TRUST_PROXY_HOPS` trong `.env` là số lớp proxy đứng trước API, để nhật ký và giới hạn đăng nhập sai ghi đúng IP người dùng: `1` khi truy cập thẳng vào `web` (mặc định), `2` khi có thêm reverse proxy tự cài. `docker-compose.prod.yml` tự đặt `2`. Đặt lớn hơn thực tế thì người dùng giả mạo được địa chỉ IP; đặt nhỏ hơn thì mọi người bị coi là cùng một IP.

## 4. Cập nhật phiên bản

### 4.1. Từ máy phát triển (khuyến nghị)

Chuẩn bị một lần: chép `scripts/deploy.config.example` thành `scripts/deploy.config` và điền địa chỉ máy chủ, khóa SSH, tên miền. Khóa công khai tương ứng phải có trong `~/.ssh/authorized_keys` của tài khoản triển khai trên máy chủ (tài khoản thuộc nhóm `docker`).

Mỗi lần cập nhật: commit mã, rồi mở **Git Bash** tại thư mục dự án và chạy:

```bash
bash scripts/deploy.sh
```

Script lần lượt: sao lưu máy chủ (`~/qlns-backups/truoc-cap-nhat-*`, giữ 10 bản), chép đúng các file đã commit, dựng lại, kiểm tra `/api/health`. Lỗi ở bước nào thì dừng ở đó. File `.env`, font trong `docker/fonts/` và dữ liệu trên máy chủ giữ nguyên; **file mã bị sửa tay trên máy chủ sẽ bị ghi đè**. Phiên bản đang chạy ghi trong file `DEPLOYED`.

### 4.2. Cập nhật tay trên máy chủ

```bash
bash scripts/backup.sh                       # sao lưu trước
# chép mã mới (git pull nếu máy chủ có kho git), rồi:
docker compose up -d --build mysql api web   # thêm "caddy" nếu dùng HTTPS bằng Caddy
curl http://localhost:8080/api/health
docker compose logs --tail 50 api            # thấy "Applying migration ..." nếu có migration mới
```

### 4.3. Quay lại bản cũ

- Migration chạy tự động và **không quay lui được**. Bản mới không thêm migration thì chỉ cần đưa lại mã cũ: `bash scripts/deploy.sh --ref <commit cũ>`.
- Bản mới có migration thì đưa mã cũ lên **rồi** khôi phục bản `truoc-cap-nhat-*` vừa tạo (mục 5). Dữ liệu nhập sau thời điểm sao lưu sẽ mất.
- Người đang dùng bị gián đoạn vài chục giây khi API khởi động lại: nên cập nhật ngoài giờ.

## 5. Sao lưu và khôi phục

Chi tiết ở [README.md](../README.md#sao-lưu-và-khôi-phục). Tóm tắt:

- `scripts/backup.ps1` (Windows) hoặc `scripts/backup.sh` (Linux): sao lưu CSDL và file đính kèm cùng thời điểm, kèm mã SHA-256.
- `scripts/restore.ps1` / `restore.sh`: khôi phục sau khi kiểm tra SHA-256 và đọc thử bản sao lưu, tự sao lưu trạng thái hiện tại trước. Lỗi giữa chừng thì in lệnh để quay lại.

**Lịch hằng ngày trên máy chủ Linux** (chạy một lần, không cần sudo):

```bash
bash scripts/install-backup-cron.sh          # 02:00 mỗi ngày, giữ 30 bản trong ~/qlns-backups
tail ~/qlns-backups/backup.log               # kiểm tra kết quả
```

**Chép sang nơi khác.** Bản sao lưu nằm cùng máy chủ sẽ mất theo nếu hỏng ổ hoặc bị xâm nhập. Trên máy phát triển hoặc máy lưu trữ (Git Bash), đặt `BACKUP_PULL_DIR` trong `scripts/deploy.config` rồi chạy:

```bash
bash scripts/pull-backup.sh                  # tải bản chưa có, kiểm tra SHA-256
```

Script báo cảnh báo nếu 2 ngày gần đây không có bản sao lưu mới, và không xóa bản đã tải (tự dọn khi cần). Muốn Windows tự chạy hằng ngày (máy phải đang bật, khóa SSH không đặt passphrase), sửa đường dẫn cho đúng rồi chạy:

```powershell
schtasks /Create /SC DAILY /ST 08:30 /TN "QLNS tai sao luu" /TR "'C:\Program Files\Git\bin\bash.exe' D:/quanlynhansu/scripts/pull-backup.sh"
```

**Khôi phục trên máy chủ** (thay toàn bộ dữ liệu hiện tại):

```bash
cd ~/quanlynhansu && bash scripts/restore.sh ~/qlns-backups/qlns-YYYYMMDD-HHMMSS
```

- **Thử khôi phục định kỳ** (mỗi quý) trên một máy thử, không thử trên máy chủ thật.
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
- [ ] Ưu tiên chỉ truy cập trong mạng nội bộ/VPN. Nếu mở ra internet: tường lửa chỉ mở cổng SSH, 80, 443; SSH đăng nhập bằng khóa; cân nhắc giới hạn dải IP được truy cập.
- [ ] Cổng MySQL không mở ra ngoài (mặc định chỉ lắng nghe `127.0.0.1`).
- [ ] Dùng HTTPS nếu truy cập qua mạng; `COOKIE_SECURE=true`.
- [ ] Phân quyền đúng: Chuyên viên chỉ thấy hồ sơ thuộc đơn vị phụ trách; quyền xem, sửa quy hoạch chỉ cấp cho người cần.
- [ ] Đã đặt lịch sao lưu, bản sao lưu nằm ở nơi khác và được bảo vệ; đã thử khôi phục thành công.
- [ ] Hệ điều hành và Docker được cập nhật bản vá.
- [ ] Các con số quy định (tuổi nghỉ hưu, hạn bước 1, mức cảnh báo, mẫu số tỷ lệ phiếu…) đã đối chiếu văn bản hiện hành.

## 8. Xử lý sự cố thường gặp

| Hiện tượng                              | Cách xử lý                                                                                                                                                                                   |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Không đăng nhập được, sau khi bật HTTPS | Kiểm tra reverse proxy giữ `X-Forwarded-Proto` và `COOKIE_SECURE=true`; dùng HTTP thì phải để `false`.                                                                                       |
| Bị chặn sau 5 lần sai mật khẩu          | Chỉ chặn tài khoản đó tại địa chỉ IP đã gõ sai; tự mở sau 15 phút, hoặc quản trị viên đặt lại mật khẩu. Người dùng ở các máy khác nhau cùng bị chặn thì kiểm tra `TRUST_PROXY_HOPS` (mục 3). |
| `api` khởi động lại liên tục            | `docker compose logs api`: thường do mật khẩu MySQL trong `.env` không khớp volume đã tạo (đổi mật khẩu sau khi đã khởi tạo không có tác dụng với volume cũ).                                |
| PDF/A lỗi hoặc rất chậm                 | Kiểm tra RAM, log `api`; thiếu font thì chép font vào `docker/fonts/` và build lại `api`.                                                                                                    |
| Hết dung lượng đĩa                      | Dọn bản sao lưu cũ (`-Keep`), `docker system prune` (cẩn thận, không dùng `-v`).                                                                                                             |
| Mất dữ liệu                             | Khôi phục từ bản sao lưu gần nhất (mục 5). **Không bao giờ chạy `docker compose down -v` trên hệ thống thật** vì lệnh này xóa volume dữ liệu.                                                |

## 9. Giới hạn hiện tại

- Email báo cáo chỉ gửi qua SMTP (chưa có Microsoft Graph); bỏ trống `SMTP_HOST` thì không gửi được.
- Bổ nhiệm mới dùng mẫu văn bản riêng: phải import mẫu loại "Bổ nhiệm mới" trước khi tạo văn bản.
- Checklist hồ sơ Điều 34 chỉ nhắc trên trang quy trình, chưa đưa vào dashboard, thông báo và email.
- Mẫu văn bản trong `samples/` chỉ để thử (chưa có `KH04`); nội dung và thể thức do đơn vị cung cấp, kiểm tra lại trước khi import.
