-- Khoá phiên soạn thảo Word đang mở: lưu bền để khởi động lại API không làm mất bản đang sửa.
ALTER TABLE `documents` ADD COLUMN `editor_key` VARCHAR(64) NULL;
