-- Thành phần hồ sơ bổ nhiệm, bổ nhiệm lại theo Điều 34 Nghị định 259/2026/NĐ-CP.
ALTER TABLE `checklist_items` ADD COLUMN `optional_on_reappoint` BOOLEAN NOT NULL DEFAULT false;

-- Danh mục khởi tạo; sau đó quản lý trên trang Quản trị. Khoản 7 và 9 không quy định hiệu lực 6 tháng
-- và không bắt buộc khi bổ nhiệm lại nếu không có nội dung mới phát sinh.
INSERT IGNORE INTO `checklist_items` (`code`, `name`, `description`, `validity_months`, `optional_on_reappoint`, `sort_order`, `updated_at`) VALUES
    ('D34_K1', 'Tờ trình, biên bản hội nghị, bảng tổng hợp và biên bản kiểm phiếu', NULL, 6, false, 1, NOW(3)),
    ('D34_K2', 'Sơ yếu lý lịch', 'Cá nhân tự khai, dán ảnh màu 4 x 6 cm, có xác nhận và đóng dấu của cơ quan quản lý.', 6, false, 2, NOW(3)),
    ('D34_K3', 'Đánh giá, nhận xét của tập thể lãnh đạo cơ quan, đơn vị', 'Bổ nhiệm: 3 năm gần nhất. Bổ nhiệm lại: cả thời hạn giữ chức vụ (Điều 40).', 6, false, 3, NOW(3)),
    ('D34_K4', 'Đánh giá, nhận xét của chi bộ cơ sở hoặc đảng ủy nơi công tác', NULL, 6, false, 4, NOW(3)),
    ('D34_K5', 'Nhận xét của cấp ủy nơi cư trú đối với bản thân và gia đình', NULL, 6, false, 5, NOW(3)),
    ('D34_K6', 'Bản tự nhận xét, đánh giá', 'Bổ nhiệm: 3 năm công tác gần nhất. Bổ nhiệm lại: cả thời hạn giữ chức vụ (Điều 40).', 6, false, 6, NOW(3)),
    ('D34_K7', 'Kết luận về tiêu chuẩn chính trị của cấp có thẩm quyền', NULL, NULL, true, 7, NOW(3)),
    ('D34_K8', 'Bản kê khai tài sản, thu nhập', NULL, 6, false, 8, NOW(3)),
    ('D34_K9', 'Bản sao văn bằng, chứng chỉ theo tiêu chuẩn chức vụ', 'Có xác nhận của cơ quan có thẩm quyền; văn bằng nước ngoài phải được công nhận.', NULL, true, 9, NOW(3)),
    ('D34_K10', 'Giấy chứng nhận sức khỏe', 'Do cơ sở y tế có thẩm quyền cấp.', 6, false, 10, NOW(3));
