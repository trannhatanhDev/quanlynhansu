# Ứng dụng Quản lý bổ nhiệm

Tài liệu đặc tả cho Claude Code. Giao tiếp, giao diện, thông báo lỗi dùng tiếng Việt; tên biến, bảng dùng tiếng Anh.

## 1. Mục tiêu và phạm vi
- Trang quản trị: ADMIN tạo tài khoản Lãnh đạo, Chuyên viên quản lý nhân sự và gán quyền theo từng chức năng (mục 8.1).
- Admin tạo, quản lý hồ sơ từng cá nhân được bổ nhiệm.
- **Phân hệ 1 – Bổ nhiệm mới:** quy trình 7 bước, dùng các bước 2–8 của bổ nhiệm lại (mục 4.2a).
- **Phân hệ 2 – Bổ nhiệm lại:** quy trình 8 bước, sinh văn bản từ mẫu Word.
- Admin import mẫu văn bản trên trang quản lý.
- Dashboard thống kê chi tiết nhân sự cho cán bộ nhân sự: cảnh báo hết hạn nhiệm kỳ, timeline giữ chức vụ, quy hoạch chức vụ theo nhiệm kỳ (mục 4.5).
- Ngoài phạm vi: ký số, bỏ phiếu điện tử, tích hợp hệ thống khác, quy trình kéo dài thời gian giữ chức vụ (chỉ cảnh báo).

## 2. Công nghệ
- Monorepo pnpm workspaces: `apps/web`, `apps/api`, `packages/shared`.
- Web: React + Vite + TypeScript, Ant Design (locale vi_VN), TanStack Query, React Router.
- API: Node.js LTS + Express + TypeScript, Zod (validate), Prisma.
- CSDL: **MySQL 8** (dữ liệu quan hệ rõ, cần transaction và báo cáo). Không dùng MongoDB.
- Sinh Word: `docxtemplater` + `pizzip`.
- Sinh Excel: `exceljs`, tự viết phần thay placeholder; kiểm tra giữ được ô gộp, định dạng, thiết lập in của mẫu.
- Tác vụ định kỳ: `node-cron`. Test: Vitest + Supertest. Triển khai: Docker Compose.

## 3. Kiến trúc
```
React SPA ──REST/JSON──> Express API ──Prisma──> MySQL
                            ├── rules/      (quy tắc thời hạn, tỷ lệ phiếu: hàm thuần)
                            ├── workflow/   (máy trạng thái các bước)
                            ├── documents/  (merge mẫu .docx, .xlsx)
                            ├── mailer/     (email báo cáo)
                            ├── jobs/       (cảnh báo hằng ngày)
                            └── storage/    (volume: templates/, generated/, attachments/)
```
Mỗi module: `routes → service → repository`. Quy tắc nghiệp vụ không viết trong route hoặc UI.

## 4. Nghiệp vụ

### 4.1. Hồ sơ cá nhân (mẫu quản lý)
| Trường | Kiểu | Ghi chú |
|---|---|---|
| Số CCCD (mã viên chức) | 12 chữ số | bắt buộc, duy nhất; mã định danh hồ sơ; hiện đầy đủ, không che, với người có quyền xem |
| Họ và tên | text | bắt buộc |
| Chức vụ được bổ nhiệm | chọn từ danh mục | bắt buộc; admin tạo sẵn danh mục, không nhập tự do |
| Thời gian bổ nhiệm | date | ngày bắt đầu nhiệm kỳ |
| Số quyết định | text | bắt buộc |
| Ngày ban hành quyết định | date | bắt buộc |
| Thời gian hết nhiệm kỳ | date | gợi ý = bắt đầu + số năm nhiệm kỳ, cho sửa theo quyết định |
| File hồ sơ minh chứng | nhiều file | PDF, DOCX, JPG, PNG |

Bổ sung phục vụ trộn văn bản và cảnh báo: đơn vị công tác, ngày sinh, giới tính, trình độ, ngày nghỉ hưu, số năm nhiệm kỳ (mặc định 5).
Bổ sung (P3): mã số chức danh nghề nghiệp (vd V.07.01.02), chức danh nghề nghiệp (vd Giảng viên cao cấp (hạng I)), đánh giá xếp loại theo năm (HTXSNV, HTTNV, HTNV, KHTNV) lưu theo từng năm; trang chi tiết giữ lịch sử mọi năm, không nhập năm chưa tới; văn bản và Excel dùng 3 năm liền trước năm ký (năm hiện tại). Văn bản in tên đầy đủ của xếp loại.
Danh sách CBVC (menu thay cho Hồ sơ cá nhân) quản lý toàn bộ viên chức của trường, hai tab: Lãnh đạo (đang giữ chức vụ) và Viên chức chưa giữ chức vụ. Hồ sơ không bắt buộc có lần bổ nhiệm. Thông tin phục vụ quy hoạch: đảng viên (ngày vào Đảng, ngày chính thức), lý luận chính trị (Sơ cấp, Trung cấp, Cao cấp, Cử nhân). (Đã bỏ ngoại ngữ, tin học, bồi dưỡng quản lý nhà nước khỏi giao diện và file Excel; cột trong CSDL giữ lại.)

Mỗi đơn vị trong danh mục được phân loại "Đơn vị thuộc" (khoa, phòng…), "Đơn vị trực thuộc" (trung tâm, trường có con dấu riêng…) hoặc "Đơn vị cấp trên", độc lập với đơn vị cấp trên; chỉ để phân loại.
Một người có nhiều lần bổ nhiệm (lưu lịch sử). Danh sách có tìm kiếm, lọc, nhập/xuất Excel.
Trạng thái lần bổ nhiệm: Đang giữ, Đang thực hiện quy trình, Tiếp tục thực hiện nhiệm vụ, Đã kết thúc, hoặc nội dung tự nhập (người nhập chọn còn giữ chức vụ hay không). Hai trạng thái giữa và nội dung tự nhập còn giữ chức vụ vẫn được tính là đang giữ và vẫn cảnh báo hạn nhiệm kỳ. Lần "Đang giữ" đang có quy trình bổ nhiệm lại (không tạm dừng) tự hiện "Đang thực hiện quy trình". Lần "Đang giữ" đã quá hạn nhiệm kỳ (ngày hết nhiệm kỳ đã qua, chưa có quyết định mới) tự hiện "Tiếp tục thực hiện nhiệm vụ", ưu tiên hơn "Đang thực hiện quy trình"; trạng thái chuyên viên đã chọn tay luôn được giữ nguyên.

Mục con của bước (Văn bản đầu vào, Soạn văn bản, Ban hành văn bản, Minh chứng): chuyên viên tick **Hoàn thành** hoặc **Bỏ qua** (bắt buộc ghi lý do); bỏ qua một mục thì cảnh báo thiếu dữ liệu của mục đó không còn khi hoàn thành bước. Mọi lần tick, đổi, bỏ tick ghi nhật ký `step_part` (bước, mục, trạng thái trước và sau, lý do, người, IP, giờ). Bảng `case_step_parts`.
Người kiêm nhiệm: phụ trách đơn vị của bất kỳ chức vụ đang giữ thì xem được toàn bộ hồ sơ; chỉ sửa được khi phụ trách đơn vị công tác chính. Phạm vi đơn vị gồm cả đơn vị con.
Nhập Excel: người đã có (theo CCCD) không bị ghi đè, chỉ thêm lần bổ nhiệm mới. Cột "Trạng thái bổ nhiệm" (cuối file mẫu, không bắt buộc): bỏ trống mà đã quá hạn thì vẫn tính là đang giữ và cảnh báo ở bước xem trước.
Mỗi người chỉ có một lần "đang giữ" cho cùng chức vụ, đơn vị. Lần bổ nhiệm có quy trình bổ nhiệm lại còn mở thì không kết thúc tay được; quyết định bổ nhiệm mới kết thúc chức vụ nào thì quy trình bổ nhiệm lại của chức vụ đó tự đóng (mở lại quyết định thì khôi phục). Hồ sơ ngừng sử dụng chỉ dừng được quy trình.
Danh mục chức vụ: cần quyền quản lý danh mục (mặc định chỉ ADMIN) để thêm, sửa, ngừng sử dụng (không xóa chức vụ đã dùng). Nhập Excel có chức vụ ngoài danh mục thì báo lỗi dòng đó.

### 4.2. Quy trình bổ nhiệm lại
| Bước | Đầu vào (upload, ghi số và ngày) | App sinh ra | Căn cứ để tick Hoàn thành |
|---|---|---|---|
| 1. Thông báo | Hồ sơ cá nhân | `CV01` Công văn thông báo hết thời hạn bổ nhiệm | Đã phát hành |
| 2. Xin chủ trương Đảng ủy Trường | Tờ trình phản hồi của đơn vị | `TT02` Tờ trình gửi Đảng ủy Trường | Đã trình |
| 3. Xin chủ trương ĐHĐN | Biên bản họp Đảng ủy | `TT03` Tờ trình gửi ĐHĐN | Đảng ủy đồng ý |
| 4. Kế hoạch | Công văn phản hồi của ĐHĐN | `KH04` Kế hoạch bổ nhiệm lại | ĐHĐN đồng ý |
| 5. Hội nghị, kiểm phiếu | Kế hoạch; báo cáo tự đánh giá | `BB05_*` Biên bản hội nghị, biên bản kiểm phiếu; `TH05` Bảng tổng hợp | Đủ kết quả các hội nghị |
| 6. Xin ý kiến Đảng ủy Trường | Bảng tổng hợp | `TT06` Tờ trình | Có ý kiến đồng ý (upload) |
| 7. Đề nghị ĐHĐN phê duyệt | Ý kiến Đảng ủy | `TT07` Tờ trình | Đã trình |
| 8. Quyết định | Công văn phản hồi của ĐHĐN | `QD08` Quyết định bổ nhiệm lại | Đã ban hành |

Quy tắc chung:
- Trạng thái bước: chưa làm → đang soạn → đã phát hành → hoàn thành. "Đang soạn" tự chuyển khi nhập dữ liệu, tạo văn bản hoặc upload; "đã phát hành" do người xử lý bấm, kèm số và ngày văn bản; "hoàn thành" tick tay. Bước đã hoàn thành bị khóa sửa, muốn sửa phải mở lại.
- Mỗi bước có khu vực **upload minh chứng** (nhiều file) và ô **tick "Hoàn thành"**. Chuyên viên quản lý nhân sự tự tick; app không tự chuyển trạng thái hoàn thành và không cần Lãnh đạo xác nhận.
- **Không bắt buộc làm tuần tự**: cả 8 bước mở ngay khi mở quy trình. Tick được cả khi chưa có minh chứng; cột "Căn cứ" ở bảng trên là hướng dẫn, người tick tự đối chiếu; thiếu minh chứng, văn bản đầu vào hoặc số liệu thì cảnh báo, hỏi xác nhận, ghi chú lý do.
- Minh chứng tải thêm được cả khi bước đã hoàn thành (không cần mở lại); sửa số liệu hoặc xoá file thì phải mở lại. Bước hoàn thành chưa có file hiện nhãn "Thiếu minh chứng".
- Ghi người tick, thời điểm. Bỏ tick = mở lại bước: cần quyền "Mở lại bước", ghi lý do; các bước sau giữ dữ liệu, gắn cờ "cần rà soát".
- Cấp trên không đồng ý → kết thúc hoặc tạm dừng hồ sơ, ghi lý do. Chuyên viên ghi kết quả "không đồng ý" (không tick được); người có quyền dừng hồ sơ chọn tạm dừng (mở tiếp được) hoặc kết thúc.
- Dữ liệu đã nhập (số, ngày văn bản đến/đi) tự đưa sang văn bản bước sau, không nhập lại.
- Tick Hoàn thành bước 8 (bắt buộc đã nhập số, ngày quyết định) → tự tạo bản ghi bổ nhiệm mới trong lịch sử, cập nhật ngày hết nhiệm kỳ. Còn bước 1–7 chưa hoàn thành thì cảnh báo, ghi lý do; có bước ghi "không đồng ý" thì chặn. Sau khi đóng quy trình vẫn bổ sung được các bước còn thiếu và minh chứng.
  - Ngày bắt đầu nhiệm kỳ mới lấy theo **ngày quyết định**; ở bước 8 nhập thời hạn (mặc định 5 năm), ngày hết nhiệm kỳ (gợi ý = ngày quyết định + thời hạn), nhiệm kỳ (ví dụ 2027-2032). Giữ cờ kiêm nhiệm của lần cũ.
  - Ngày quyết định ở tương lai hoặc trước ngày mở quy trình: cảnh báo, phải xác nhận và ghi lý do (dễ gõ nhầm năm). Chức vụ ngừng dùng giữa chừng vẫn hoàn thành được quy trình đã mở. Dời ngày hết nhiệm kỳ khi quy trình đang mở thì hạn bước 1 dời theo.
  - Trước khi hoàn thành có **hộp thoại xác nhận** nêu rõ lần bổ nhiệm sẽ kết thúc và lần mới sẽ tạo. Lần cũ chuyển "đã kết thúc", quy trình đóng ("hoàn thành").
  - Nút **"Hoàn thành hồ sơ"** (quyền xử lý), tách riêng với nút "Tạm dừng / Kết thúc" (quyền dừng hồ sơ): bắt buộc nhập số, ngày quyết định, thời hạn, ngày hết nhiệm kỳ rồi hoàn thành bước 8 theo đúng các quy tắc trên. Hồ sơ đang tạm dừng phải mở tiếp trước.
  - Chỉ **ADMIN** mở lại bước 8 đã hoàn thành; việc này hoàn tác lần bổ nhiệm vừa tạo (xoá mềm), khôi phục lần cũ (kể cả trạng thái đã chọn tay) và mở lại quy trình. Bị chặn khi lần vừa tạo đã kết thúc, đã có quyết định sau hoặc đang có quy trình bổ nhiệm lại.
  - Bước 7 và 8 có kết quả đồng ý / không đồng ý của cấp trên như bước 3, 4. Bước 6 không có văn bản đầu vào: ý kiến Đảng ủy được upload làm minh chứng, số và ngày ghi ở đầu vào bước 7.

### 4.2a. Quy trình bổ nhiệm mới
- 7 bước = bước 2–8 ở trên (không có Thông báo). CSDL lưu số bước 2–8, giao diện hiển thị 1–7.
- Mở cho mọi viên chức trong danh sách, với một chức vụ và đơn vị. Cảnh báo (mở được khi ghi lý do): còn dưới 60 tháng đến tuổi nghỉ hưu (cấu hình `appointment.new_min_months`), chưa có ngày nghỉ hưu, chưa có trong quy hoạch chức vụ đó. Chặn khi đang giữ đúng chức vụ, đơn vị hoặc đã có hồ sơ mở.
- Hồ sơ dùng một lần bổ nhiệm dự kiến (`appointments.status = PROPOSED`), không tính là đang giữ. Hoàn thành bước Quyết định thì thành "đang giữ".
- Chức vụ đang giữ khác: người xác nhận tick chức vụ sẽ kết thúc (từ ngày quyết định); chức vụ không tick chuyển thành kiêm nhiệm. ADMIN mở lại bước Quyết định thì hoàn tác.
- Mẫu văn bản riêng: mỗi mẫu có `case_type` (bổ nhiệm lại hoặc bổ nhiệm mới).

### 4.3. Bước 5: hội nghị và phiếu
- Danh sách hội nghị cấu hình được, lấy theo Kế hoạch (**Quản trị → Loại hội nghị**). Mặc định: (a) hội nghị cán bộ chủ chốt; (b) ý kiến cấp ủy bằng văn bản; (c) tập thể lãnh đạo. Không bắt buộc đủ 3 loại: mỗi hồ sơ thêm các hội nghị theo Kế hoạch, một loại có thể họp nhiều lần.
- Mỗi hội nghị: thời gian, địa điểm, chủ trì, thư ký, thành phần, ban kiểm phiếu. Thành phần và ban kiểm phiếu **chọn từ hồ sơ cá nhân** (liên kết `personId`, lưu kèm họ tên, chức vụ tại thời điểm họp); hồ sơ cá nhân sẽ mở rộng cho toàn bộ viên chức của trường, kể cả người không giữ chức vụ bổ nhiệm.
- Số liệu phiếu: triệu tập, có mặt, phát ra, thu về, hợp lệ, không hợp lệ, đồng ý, không đồng ý.
- Kiểm tra: có mặt ≤ triệu tập; phát ra ≤ triệu tập (loại tính trên số có mặt: phát ra ≤ có mặt); thu về ≤ phát ra; hợp lệ + không hợp lệ = thu về; đồng ý + không đồng ý = hợp lệ.
- Tỷ lệ đồng ý: hội nghị (a) và ý kiến cấp ủy (b) tính trên số **có mặt**; (c) tính trên số **được triệu tập**. Mẫu số là thuộc tính của loại hội nghị; loại do người dùng thêm có thể chưa quy định (khi đó chỉ xác nhận kết luận tay).
- Phân loại `>50%`, `=50%`, `<50%`: app gợi ý, người dùng xác nhận kết luận. `=50%` và `<50%` **chỉ cảnh báo** (ở danh sách hội nghị và khi tick Hoàn thành, phải ghi lý do), không chặn. Kết luận khác với tỷ lệ tính từ số phiếu thì bắt buộc ghi lý do (`votes.conclusion_note`) và vẫn cảnh báo khi hoàn thành bước.
- Bước 5 đủ kết quả khi mọi hội nghị đã có số liệu phiếu và kết luận được xác nhận; thiếu thì cảnh báo, vẫn tick được khi ghi lý do. Văn bản đầu vào của bước là báo cáo tự đánh giá (Kế hoạch là đầu ra của bước 4).
- `TH05`: một bảng gồm mọi hội nghị, số phiếu, tỷ lệ, kết luận; xuất theo định dạng mẫu đã import (Word hoặc Excel), kèm nút xuất dữ liệu ra Excel.

### 4.4. Thời hạn và cảnh báo
Tham chiếu Nghị định 259/2026/NĐ-CP, Điều 34–40 (viên chức quản lý).
**Phải đối chiếu văn bản gốc, quy định của Đảng và quy định của ĐHĐN trước khi dùng thật.** Mọi con số đưa vào cấu hình.
- Bước 1 phải xong chậm nhất 90 ngày trước khi hết nhiệm kỳ.
- Quyết định (bước 8) ban hành trước ngày hết hạn ít nhất 01 ngày làm việc; quá hạn thì gắn cờ.
- Còn đến tuổi nghỉ hưu dưới 24 tháng (nhiệm kỳ 5 năm) hoặc 18 tháng (3 năm): cảnh báo thuộc diện kéo dài, không mở quy trình bổ nhiệm lại. Số tháng tính từ ngày hết nhiệm kỳ đến ngày nghỉ hưu. Hồ sơ chưa có ngày nghỉ hưu: cảnh báo, vẫn mở được khi xác nhận và ghi lý do.
- Tạm hoãn (đi học/công tác nước ngoài hoặc điều trị nội trú từ 3 tháng, thai sản, đang điều tra/thanh tra): ghi lý do, thời gian.
- Nhiệm kỳ mới không quá ngày nghỉ hưu (khoản 1 Điều 35): ngày hết nhiệm kỳ gợi ý dừng ở ngày nghỉ hưu; nhập quá thì cảnh báo, phải ghi lý do. Nhiệm kỳ đã đến ngày nghỉ hưu thì không tính là diện kéo dài và không mở bổ nhiệm lại.
- Quyết định bổ nhiệm lại ký sau ngày hết nhiệm kỳ cũ: cảnh báo theo khoản 4 Điều 35 (thời hạn tính từ ngày hết nhiệm kỳ cũ, ghi rõ trong quyết định), phải ghi lý do. Hệ thống vẫn lấy ngày bắt đầu theo ngày quyết định (mục 4.2).
- Hồ sơ minh chứng có checklist theo Điều 34, cảnh báo giấy tờ hết hiệu lực. Triển khai: thẻ "Thành phần hồ sơ (Điều 34)" ở trang quy trình (bảng `checklist_items`, `case_checklist`), người xử lý ghi đã có, ngày lập, ghi chú; đúng 6 tháng vẫn còn hiệu lực; xét tại hôm nay, quy trình đã xong thì xét tại ngày quyết định. Khoản 7, 9 không bắt buộc khi bổ nhiệm lại. Chỉ nhắc, không chặn hoàn thành bước. Danh mục, số tháng hiệu lực: **Quản trị → Thành phần hồ sơ** (quyền quản lý danh mục).
- Triển khai P6: mức cảnh báo, hạn bước 1, hạn quyết định (ngày làm việc, trừ thứ Bảy, Chủ nhật và danh sách ngày nghỉ lễ), nhiệm kỳ mặc định, số tháng tối thiểu đến tuổi nghỉ hưu theo từng nhiệm kỳ, lộ trình tuổi nghỉ hưu nam, nữ đều cấu hình ở **Quản trị → Cấu hình → Cảnh báo, thời hạn và tuổi nghỉ hưu**. Đổi lộ trình tuổi chỉ ảnh hưởng gợi ý, không sửa ngày nghỉ hưu đã lưu. Nhiệm kỳ không có trong bảng số tháng thì chỉ cảnh báo khi mở quy trình. Job tạo thông báo trong app cho Lãnh đạo và Chuyên viên theo đơn vị phụ trách, chạy khi API khởi động rồi mỗi 6 giờ, không tạo trùng. Nhóm "Thuộc diện kéo dài" hiện trên dashboard. Nhóm tuổi (cố định trong mã): dưới 40, 40–49, 50–54, 55–59, từ 60.

### 4.5. Dashboard thống kê nhân sự
**A. Tổng quan**
- Thẻ số liệu: tổng người giữ chức vụ; sắp hết nhiệm kỳ; đang bổ nhiệm lại; đã bổ nhiệm lại trong năm. Không có thẻ "Quá hạn": người quá hạn chưa có quyết định bổ nhiệm mới được tính là tiếp tục thực hiện nhiệm vụ (mục 4.1), xem bằng bộ lọc ở tab Cảnh báo.
- Thống kê theo đơn vị, chức vụ, giới tính, độ tuổi, trình độ.
- Biểu đồ: số hồ sơ theo bước (1–8); số hết nhiệm kỳ theo tháng/quý.
- Bổ nhiệm mới: thẻ "Đang bổ nhiệm mới" (kèm số đã xong trong năm), biểu đồ theo bước 1–7; lọc theo đơn vị, chức vụ, không lọc theo năm hết nhiệm kỳ.
- Thẻ "Thành phần hồ sơ (Điều 34)": số quy trình đang xử lý có giấy tờ hết hiệu lực, sắp hết hiệu lực (30 ngày), còn thiếu; cần quyền xem bổ nhiệm lại. Job thông báo giấy tờ hết và sắp hết hiệu lực (mỗi giấy tờ một lần cho mỗi tình trạng); thành phần còn thiếu chỉ hiện ở dashboard.
- Bấm thẻ hoặc phần biểu đồ mở danh sách (`GET /api/dashboard/list`), xuất được Excel; có nút xuất thống kê, timeline cá nhân, quy hoạch. Quyền xuất: `file:export`, có ghi nhật ký.
- "Đã bổ nhiệm lại trong năm" chỉ đếm hồ sơ bổ nhiệm lại, theo bộ lọc đơn vị, chức vụ. Danh sách "Đang bổ nhiệm lại" gồm cả hồ sơ chưa đến mốc cảnh báo.

**B. Cảnh báo hết hạn nhiệm kỳ**
- Cảnh báo sớm **ít nhất 90 ngày** trước ngày hết nhiệm kỳ. Mặc định 3 mức: 180 ngày (chuẩn bị), 120 ngày (sắp đến hạn thông báo), 90 ngày (khẩn). Cấu hình được, mức khẩn không nhỏ hơn 90.
- Quá mốc 90 ngày mà chưa phát hành `CV01`: gắn cờ "Trễ hạn thông báo". Quá ngày hết nhiệm kỳ chưa có quyết định: mức "Tiếp tục thực hiện nhiệm vụ" (giao diện, thông báo, email không dùng chữ "Quá hạn").
- Bảng cảnh báo: họ tên, chức vụ, đơn vị, ngày hết nhiệm kỳ, số ngày còn lại, bước hiện tại, màu mức cảnh báo; có nút mở quy trình bổ nhiệm lại.
- Job chạy hằng ngày, hiển thị thông báo trong app. Email: gửi thủ công bằng nút (mục 4.6), và có thể bật **gửi tự động** (Quản trị → Cấu hình → Email cảnh báo): mỗi Lãnh đạo một thư riêng trong phạm vi mình phụ trách, chỉ khi có hồ sơ cần cảnh báo, tối đa một thư mỗi ngày, hằng ngày hoặc mỗi thứ Hai, gửi sau 7 giờ sáng.

**C. Timeline cá nhân**
- Chọn một người, xem các giai đoạn bổ nhiệm, bổ nhiệm lại, giữ chức vụ theo trục thời gian.
- Mỗi mốc: chức vụ, đơn vị, từ ngày, đến ngày, số và ngày quyết định, file minh chứng.
- Phân biệt: đã kết thúc, đang giữ, đang làm quy trình; thể hiện chức vụ kiêm nhiệm và khoảng trống.
- Bổ nhiệm lại trước hạn: timeline hiện lần cũ kết thúc vào ngày bắt đầu lần mới, kèm ghi chú ngày hết nhiệm kỳ theo quyết định cũ; ngày đã lưu trong hồ sơ không đổi.
- Cho nhập bổ sung lịch sử trước khi dùng app.

**D. Quy hoạch chức vụ theo nhiệm kỳ**
- Người có quyền quản lý nhiệm kỳ (mặc định ADMIN) tạo danh mục nhiệm kỳ quy hoạch (ví dụ 2025–2030).
- Mỗi bản ghi: người, chức vụ quy hoạch (chọn từ danh mục), đơn vị, nhiệm kỳ, số và ngày quyết định phê duyệt, trạng thái (đang quy hoạch, bổ sung, đưa ra khỏi quy hoạch, đã bổ nhiệm), file minh chứng. Nhập tay hoặc từ Excel.
- Xem theo chức vụ (ai được quy hoạch) và theo người (quy hoạch chức vụ nào); chỉ rõ chức vụ chưa có người kế cận.
- Hiển thị cả trên timeline cá nhân.
- Triển khai P6b: menu **Quy hoạch** (quyền xem quy hoạch) có hai cách xem: theo chức vụ (người đang giữ, người kế cận) và theo người. **Chưa có người kế cận** = chức vụ (theo đơn vị) đang có người giữ nhưng số người ở trạng thái đang quy hoạch hoặc bổ sung trong nhiệm kỳ đang xem ít hơn mức tối thiểu (cấu hình `planning.min_successors`, mặc định 1): đếm người kế cận trên toàn trường, người ngoài phạm vi của người xem chỉ hiện số lượng, không nêu tên; hiện cảnh báo trên màn hình, thẻ ở dashboard và thông báo cho người có quyền xem quy hoạch. Mỗi bản ghi có file minh chứng, nhập từ Excel (xem trước báo lỗi từng dòng), xuất Excel. Cùng người, chức vụ, đơn vị, nhiệm kỳ chỉ một bản ghi. Khi người được quy hoạch đã giữ đúng chức vụ, hệ thống chỉ **gợi ý** chuyển sang "Đã bổ nhiệm". Mọi thao tác xem danh sách, xuất, nhập, đổi trạng thái đều ghi nhật ký.

Mọi mục lọc được theo đơn vị, chức vụ, năm/nhiệm kỳ; bấm số liệu mở danh sách; xuất Excel.

### 4.6. Gửi email báo cáo cho Lãnh đạo
- Nút **"Gửi email báo cáo"** trên Dashboard, người có quyền này mới thấy (mặc định Chuyên viên).
- Bấm nút → màn xem trước (người nhận, tiêu đề, nội dung, tệp đính kèm, ghi chú thêm) → xác nhận gửi.
- Người nhận: Lãnh đạo đang hoạt động, phụ trách đơn vị trong phạm vi báo cáo; lấy từ tài khoản, không nhập địa chỉ tự do.
- Mỗi Lãnh đạo một thư riêng, chỉ có số liệu các đơn vị vừa thuộc phạm vi người gửi vừa do người đó phụ trách. Lịch sử gửi chỉ hiện thư mình gửi, gửi cho mình hoặc cho người có phạm vi nằm trong phạm vi của mình (ADMIN xem tất cả).
- Dữ liệu lấy **tại thời điểm bấm gửi**; ghi rõ ngày giờ chốt số liệu.
- Nội dung: số liệu tổng quan; hồ sơ quá hạn, trễ thông báo, sắp hết nhiệm kỳ (180/120/90 ngày); tiến độ hồ sơ bổ nhiệm lại, bổ nhiệm mới theo bước; các bước hoàn thành trong 7 ngày qua, ai tick; link vào app.
- Đính kèm Excel chi tiết. Không kèm file minh chứng, phiếu chi tiết và dữ liệu quy hoạch.
- Gửi qua hàng đợi, thử lại khi lỗi; hiển thị trạng thái đã gửi/thất bại. "Đã gửi" nghĩa là máy chủ thư đã nhận.
- Chặn bấm đúp và gửi lặp trong 5 phút (cấu hình được). Lưu lịch sử: người gửi, người nhận, thời điểm, bản chụp số liệu, kết quả.
- Triển khai: SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `APP_URL` trong `.env`; bỏ trống `SMTP_HOST` thì nút gửi báo "chưa cấu hình"). Hàng đợi quét mỗi phút, thử tối đa 3 lần (chờ 2 rồi 10 phút). Nút "Lịch sử gửi email" ở Dashboard; nút "Gửi thử cho tôi" ở Quản trị → Cấu hình. Nội dung gồm số liệu tổng quan, tiến độ theo bước, bước hoàn thành trong 7 ngày qua (thân thư tối đa 30 dòng, đủ trong Excel) và bảng hồ sơ cần cảnh báo.
- Soạn thảo Word ngay trên web: nút "Soạn thảo" ở bảng văn bản mở file .docx trong khung ONLYOFFICE Document Server (container `onlyoffice`, chỉ truy cập qua nginx của web ở `/onlyoffice/`). `POST /api/documents/:id/edit-session` (cần quyền sửa hồ sơ, bước chưa khóa) trả cấu hình ký JWT; Document Server lấy file và gửi bản đã sửa về `/editor/files/:id/{contents,callback}` bằng mã truy cập ngắn hạn (8 giờ, gắn một văn bản, một người dùng) và callback ký JWT bằng `ONLYOFFICE_JWT_SECRET` (đặt trong `.env`, bỏ trống thì tắt tính năng). Nút Lưu gọi `POST /api/documents/:id/force-save` (lệnh forcesave, chờ callback status 6); đóng trình soạn thảo thì Document Server gửi status 2. Trước khi lưu, giao diện chờ trình soạn thảo gửi hết chữ vừa gõ; bấm Đóng thì tự lưu phần còn lại. Mỗi lần lưu ghi đè file, xoá PDF/A cũ (nội dung không đổi thì giữ nguyên); "Lưu và xuất PDF/A" lưu rồi chuyển lại PDF/A bằng LibreOffice. Ghi nhật ký mở, sửa. Khóa phiên đang mở lưu ở `documents.editor_key`, khởi động lại API không làm mất bản đang sửa. Mỗi lần ghi đều kiểm tra lại quyền và bước chưa khóa (bị từ chối thì ghi nhật ký `edit_rejected`); trước khi hoàn thành bước, hệ thống tự lưu các văn bản của bước còn đang mở. Khoảng 1–2 GB RAM (đo thực tế ~0,9–1 GB). Mã: `modules/documents/editor.ts`, `pages/persons/DocumentEditor.tsx`.
- Email gửi qua lớp `mailer` có thể thay thế: SMTP (`nodemailer`) hoặc Microsoft Graph. Cấu hình và secrets trong `.env`; có nút gửi thử cho ADMIN. Môi trường phát triển dùng máy chủ thư giả (Mailpit).

## 5. Mô hình dữ liệu
| Bảng | Trường chính |
|---|---|
| users | username, full_name, email, password_hash, role_id, unit_id, active |
| roles, permissions | code, name; resource, action |
| role_permissions, user_permissions | role_id/user_id, permission_id, allow |
| user_units | user_id, unit_id (đơn vị phụ trách) |
| units | name, short_name, parent_id |
| positions | code, name, active |
| qualifications | name, sort_order, active |
| login_attempts | username, ip, failed_count, counted_at |
| persons | national_id, full_name, gender, dob, unit_id, qualifications, retirement_date |
| appointments | person_id, position_id, unit_id, start_date, end_date, term_years, decision_no, decision_date, status |
| position_history | person_id, position_id, unit_id, from_date, to_date, concurrent, source_appointment_id, note |
| planning_terms | name, from_year, to_year, active |
| plannings | person_id, position_id, unit_id, term_id, decision_no, decision_date, status |
| cases | type (REAPPOINT, NEW), appointment_id, current_step, status, notify_due, decision_due, replaced_appointments (JSON) |
| case_steps | case_id, step_no, status, done_by, done_at, needs_review, note |
| external_docs | case_step_id, kind, number, date, result, file_id |
| meetings | case_id, type, held_at, location, chair, secretary, members (JSON) |
| votes | meeting_id, summoned, present, issued, collected, valid, invalid, agree, disagree, conclusion |
| files | owner_type, owner_id, original_name, path, mime, size |
| templates | code, name, doc_type, step_no (null = dùng chung), active |
| template_versions | template_id, version, file_id, placeholders (JSON: tên, nhãn, kiểu, bắt buộc) |
| documents | case_id, template_version_id, number, date, data_snapshot (JSON), file_id, created_by |
| email_logs | sender_id, recipients, subject, data_snapshot (JSON), status, error, sent_at |
| settings, holidays, audit_logs | cấu hình, ngày nghỉ, nhật ký |

Không xóa cứng; dùng `deleted_at`.

## 6. Sinh văn bản từ mẫu Word, Excel
- Trang **Quản trị → Mẫu văn bản**: mỗi mã mẫu (`CV01`, `TT02`, `TT03`, `KH04`, `BB05_*`, `TH05`, `TT06`, `TT07`, `QD08`) một dòng, có nút **Nhập mẫu**, Tải về, Xem trường, Lịch sử phiên bản. Cần quyền quản lý mẫu (mặc định chỉ ADMIN) để import.
- **Tự bổ sung mẫu mới** (không cần sửa code): nút "Thêm mẫu" nhập mã (không trùng), tên, loại văn bản, bước áp dụng (1–8 hoặc "dùng chung"), file `.docx`/`.xlsx`. Danh sách mã ở trên chỉ là dữ liệu khởi tạo, không hard-code.
  - Một bước có thể có nhiều mẫu; tab quy trình liệt kê mọi mẫu đang dùng của bước đó để chọn tạo.
  - Placeholder ngoài từ điển: người import đặt nhãn, kiểu (chữ, ngày, số), bắt buộc hay không; khi tạo văn bản, form hiện ô để nhập tay. Báo cho người import biết để phát hiện lỗi gõ sai tên trường.
  - Cho sửa thông tin, thay file (phiên bản mới), ngừng sử dụng. Không xóa mẫu đã sinh văn bản.
- Nhận `.docx` và `.xlsx` (không nhận file có macro). Văn bản xuất ra cùng định dạng với mẫu.
- Mẫu `.xlsx` (ví dụ bảng tổng hợp phiếu `TH05`): cùng cú pháp `{ten_truong}` trong ô; danh sách lặp theo dòng, giữ định dạng dòng mẫu, công thức tổng phải bao đủ các dòng thêm. Bước chưa có mẫu thì khóa nút tạo văn bản, báo rõ.
- File mẫu để phát triển đặt trong `samples/`. Placeholder dạng `{ho_ten}`, bảng lặp `{#danh_sach}...{/danh_sach}`.
- Import mẫu → quét placeholder → đối chiếu từ điển trường → báo trường lạ.
- Quy trình: chọn hồ sơ và mẫu → form tự điền → người dùng sửa, bổ sung → xem lại → xuất .docx hoặc .xlsx theo mẫu.
- Giữ nguyên định dạng mẫu (thể thức NĐ 30/2020/NĐ-CP; văn bản Đảng theo hướng dẫn riêng). Code không tự đổi font, lề.
- Thiếu trường bắt buộc thì chặn xuất, liệt kê trường thiếu. Số, ký hiệu văn bản để trống nếu chưa cấp.
- Lưu `data_snapshot` và phiên bản mẫu để tái tạo được.
- Xưng hô trong văn bản dùng học hàm, học vị (PGS. TS., TS., ThS.), chọn ở ô Trình độ của hồ sơ theo danh mục trình độ do người có quyền quản lý danh mục tự quản lý ở trang Quản trị (khởi tạo: `PGS.TS., TS., ThS, KS, CN`; không gõ tự do; đổi tên thì hồ sơ đổi theo; chỉ ngừng sử dụng, không xóa); điền cho `{trinh_do}` và `{ong_ba}`. Danh mục có thêm tên đầy đủ; khi tạo văn bản chọn ghi **đầy đủ** (mặc định) hoặc **viết tắt**, hoặc tự gõ; văn bản in đúng chữ trong ô, không sửa hồ sơ. `{ngay_thang_ky}` cho dòng "ngày … tháng … năm …".
- Người ký, chức vụ người ký: mặc định lấy từ cấu hình, sửa được khi tạo văn bản.
- **Bảng lặp** (bước 5): chỉ nhận các bảng có sẵn, dữ liệu do hệ thống điền: `{#thanh_phan}`, `{#ban_kiem_phieu}` (cột `stt, ho_ten, chuc_vu, vai_tro`) cho biên bản của một hội nghị; `{#hoi_nghi}` (cột `stt, loai_hoi_nghi, thoi_gian_hop, dia_diem, trieu_tap, co_mat, phat_ra, thu_ve, hop_le, khong_hop_le, dong_y, khong_dong_y, ty_le_dong_y, ket_luan_hoi_nghi`) cho bảng tổng hợp `TH05`. Trong Word đặt `{#ten}` ở ô đầu, `{/ten}` ở ô cuối của dòng bảng; trong Excel đặt trên cùng một dòng. Mẫu dùng bảng hoặc cột lạ bị từ chối khi import. Mẫu có trường của một hội nghị (`{loai_hoi_nghi}`, `{co_mat}`, …) hoặc bảng `thanh_phan`, `ban_kiem_phieu` thì khi tạo văn bản phải chọn hội nghị.
- Từ điển trường ban đầu: `ho_ten, ong_ba, ngay_sinh, trinh_do, chuc_vu, don_vi, so_qd_cu, ngay_qd_cu, so_van_ban_den, ngay_van_ban_den, tu_ngay, den_ngay, thoi_han, so_van_ban, ngay_ky, nguoi_ky, chuc_vu_nguoi_ky`.

## 7. Màn hình
1. Dashboard (mục 4.5): Tổng quan, Cảnh báo, Timeline, Quy hoạch.
2. Hồ sơ cá nhân: danh sách, thêm/sửa, file minh chứng, timeline bổ nhiệm.
3. Bổ nhiệm mới: danh sách hồ sơ, mở hồ sơ, quy trình 7 bước.
4. Bổ nhiệm lại → trang **Quản lý các cá nhân** (mục 7.1).
5. Quản trị: mẫu văn bản, người dùng, phân quyền, đơn vị, danh mục chức vụ, nhiệm kỳ quy hoạch, cấu hình.

### 7.1. Phân hệ bổ nhiệm lại: Quản lý các cá nhân
**Danh sách**
- Hiện các cá nhân đang giữ chức vụ, **sắp theo ngày hết nhiệm kỳ tăng dần** (mặc định): quá hạn chưa có quyết định nằm trên cùng, rồi đến người sắp hết hạn nhất.
- Cột: họ tên, chức vụ, đơn vị, ngày hết nhiệm kỳ, số ngày còn lại, mức cảnh báo (có màu), bước hiện tại ("Chưa mở quy trình" nếu chưa có).
- Một người kiêm nhiệm nhiều chức vụ: mỗi chức vụ một dòng.
- Tìm theo tên; lọc theo đơn vị, chức vụ, mức cảnh báo; phân trang và sắp xếp ở server.

**Chi tiết** (bấm vào một dòng; URL riêng, quay lại giữ nguyên bộ lọc)
- Tab **Thông tin cá nhân**: các trường ở mục 4.1, file minh chứng, timeline giữ chức vụ.
- Tab **Quy trình xử lý bổ nhiệm**: thanh 8 bước; mỗi bước có đầu vào, tạo văn bản, upload minh chứng (gồm bản đã ký), tick Hoàn thành.
- Chưa có quy trình: nút "Mở quy trình bổ nhiệm lại" (người có quyền xử lý); thuộc diện kéo dài hoặc tạm hoãn thì báo lý do.
- Xem lại được các quy trình của nhiệm kỳ trước (chỉ đọc).

## 8. Bảo mật
- Đăng nhập nội bộ, mật khẩu băm argon2, session cookie httpOnly; để sẵn lớp adapter cho SSO Microsoft 365 sau này.
- Sai mật khẩu 5 lần thì chặn 15 phút theo cặp tên đăng nhập + địa chỉ IP (`login_attempts`), không khoá cả tài khoản để người ngoài không chặn được người khác. `TRUST_PROXY_HOPS` = số lớp proxy trước API, đặt sai thì ghi sai IP.
- Phân quyền theo mục 8.1. Cá nhân được bổ nhiệm không đăng nhập ở bản đầu.
- Thông tin quy hoạch là dữ liệu nhạy cảm: chỉ người được gán quyền xem quy hoạch mới xem; ghi log cả thao tác xem, xuất.
- Dữ liệu nhân sự là dữ liệu cá nhân: file không public, tải qua API có kiểm tra quyền, ghi audit log.
- Kiểm tra loại/kích thước file upload; secrets trong `.env` (không commit); chỉ chạy mạng nội bộ/VPN; backup DB và storage hằng ngày.
- Không commit dữ liệu thật. Seed dùng dữ liệu giả.
- Nhật ký hệ thống (Quản trị → Nhật ký hệ thống, quyền `audit:view` mặc định chỉ ADMIN): chỉ đọc, lọc theo hành động, đối tượng, ngày, xuất Excel (việc xuất cũng được ghi). Mật khẩu, mã băm, token, số CCCD bị che tự động ở mọi bản ghi. Sao lưu, khôi phục bằng `scripts/`; hướng dẫn triển khai ở `docs/TRIEN-KHAI.md`.

### 8.1. Phân quyền
Vai trò: `ADMIN` (hiển thị "Quản trị"), `MANAGER` ("Lãnh đạo"), `SPECIALIST` ("Chuyên viên").

ADMIN: tạo, sửa, khóa tài khoản; đặt lại mật khẩu; gán vai trò, đơn vị phụ trách và quyền. Mỗi vai trò có bộ quyền mặc định, ADMIN chỉnh thêm/bớt cho từng người trên bảng tích chọn (chức năng × thao tác).

Quyền mặc định (X = có; ADMIN đổi được):
| Chức năng | Thao tác | Lãnh đạo | Chuyên viên |
|---|---|---|---|
| Dashboard, cảnh báo, timeline | xem | X | X |
| Hồ sơ cá nhân, minh chứng | xem | X | X |
| Hồ sơ cá nhân, minh chứng | thêm, sửa, nhập Excel |  | X |
| Hồ sơ cá nhân | ngừng sử dụng | X |  |
| Hồ sơ cá nhân, lần bổ nhiệm | xoá |  | X |
| Bổ nhiệm lại (8 bước) | xem | X | X |
| Bổ nhiệm lại | xử lý bước, upload minh chứng, tick Hoàn thành, nhập phiếu, tạo văn bản |  | X |
| Bổ nhiệm lại | mở lại bước, dừng hồ sơ | X |  |
| Quy hoạch | xem | X | X |
| Quy hoạch | thêm, sửa |  |  |
| Xuất Excel, tải file | thực hiện | X | X |
| Email báo cáo | gửi |  | X |
| Email báo cáo | xem lịch sử gửi | X | X |
| Mẫu văn bản, danh mục, nhiệm kỳ, cấu hình | quản lý |  |  |
| Tài khoản, phân quyền | quản lý |  |  |

- Xoá là xoá mềm, kèm quy trình, văn bản, file, quy hoạch liên quan (xem trước số lượng rồi xác nhận). Xoá lần đang giữ thì lần trước cùng chức vụ, đơn vị trở lại "đang giữ". Thêm hoặc nhập Excel lại số CCCD đã xoá thì lập lại hồ sơ bằng thông tin mới. Chỉ xoá được trong phạm vi đơn vị phụ trách.
- ADMIN có toàn bộ quyền; hai dòng quản trị và quyền sửa quy hoạch mặc định chỉ ADMIN có. Riêng quyền quản lý tài khoản, phân quyền không gán cho vai trò khác.
- API kiểm tra quyền và phạm vi đơn vị ở mọi request; UI ẩn menu, nút không có quyền; gõ thẳng địa chỉ trang không có quyền thì báo rõ.
- Đổi quyền hoặc khóa tài khoản có hiệu lực ngay; ghi audit log. Không cho khóa ADMIN cuối cùng.

## 9. Lộ trình thực hiện
Làm từng giai đoạn; xong thì chạy test, tóm tắt và **dừng chờ xác nhận**.
- [x] P0: khung monorepo, Docker Compose (MySQL), Prisma schema, seed. Nếu đã có code theo đặc tả cũ thì rà soát, đề xuất migration trước.
- [x] P1: đăng nhập, phân quyền, đơn vị, danh mục chức vụ, hồ sơ cá nhân, upload minh chứng.
- [x] P2: import mẫu và sinh văn bản (thử với `CV01`).
- [x] P3: quy trình bước 1–4.
- [x] P4: bước 5 (hội nghị, phiếu, tổng hợp).
- [x] P5: bước 6–8, cập nhật lịch sử bổ nhiệm.
- [x] P6: quy tắc thời hạn, cảnh báo, dashboard tổng quan, timeline.
- [x] P6b: quản lý quy hoạch theo nhiệm kỳ.
- [x] P6c: email báo cáo cho Lãnh đạo, lịch sử gửi. Còn lại: gửi qua Microsoft Graph (chỉ khi không dùng được SMTP).
- [x] P7: audit log, backup, hướng dẫn triển khai.
- [x] P8: quy trình bổ nhiệm mới 7 bước (mục 4.2a). Còn lại: mẫu văn bản riêng (người dùng tự nhập ở Quản trị).

## 10. Tiêu chí nghiệm thu
- Tick Hoàn thành khi thiếu minh chứng, văn bản đầu vào hoặc số liệu thì phải xác nhận và ghi lý do; không bắt buộc theo thứ tự bước (mục 4.2).
- Danh sách Quản lý các cá nhân sắp đúng theo ngày hết nhiệm kỳ trên toàn bộ dữ liệu, không chỉ trong một trang.
- Thêm một mẫu mới có trường lạ trên giao diện và sinh được văn bản mà không sửa code.
- Chạy trọn 8 bước với dữ liệu giả, sinh đủ văn bản.
- Cảnh báo xuất hiện đúng ở các mốc 180/120/90 ngày; timeline khớp lịch sử quyết định.
- Test biên: đúng 90 ngày; đúng 24/18 tháng; phiếu đúng 50%; hạn quyết định rơi sau ngày nghỉ.
- Văn bản xuất ra mở được bằng Word hoặc Excel, không còn placeholder, đúng định dạng mẫu.
- Email báo cáo đến đúng Lãnh đạo, số liệu khớp Dashboard tại thời điểm gửi.
- Người không có quyền không xem, tải được hồ sơ; gọi thẳng API cũng bị từ chối.
- Đổi quyền trên trang quản trị có tác dụng ngay.

## 11. Quy ước cho Claude Code
- Đọc hết tài liệu, đề xuất kế hoạch P0 trước khi viết code.
- Nghiệp vụ chưa rõ thì hỏi, không tự suy đoán quy định.
- TypeScript strict; commit nhỏ theo từng tính năng.
