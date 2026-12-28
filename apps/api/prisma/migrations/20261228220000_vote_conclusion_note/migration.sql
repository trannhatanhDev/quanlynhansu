-- Lý do khi kết luận hội nghị khác với tỷ lệ tính từ số phiếu.
ALTER TABLE `votes` ADD COLUMN `conclusion_note` VARCHAR(500) NULL;
