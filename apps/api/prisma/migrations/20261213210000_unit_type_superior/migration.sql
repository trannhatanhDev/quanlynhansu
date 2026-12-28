-- Thêm loại đơn vị cấp trên.
ALTER TABLE `units` MODIFY COLUMN `type` ENUM('MEMBER', 'AFFILIATED', 'SUPERIOR') NULL;
