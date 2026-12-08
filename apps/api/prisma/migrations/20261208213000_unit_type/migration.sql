-- Phân loại đơn vị: thuộc hoặc trực thuộc. Đơn vị đã có để trống, người quản trị chọn khi sửa.
ALTER TABLE `units` ADD COLUMN `type` ENUM('MEMBER', 'AFFILIATED') NULL;
