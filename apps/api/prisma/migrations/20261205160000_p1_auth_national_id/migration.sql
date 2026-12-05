-- AlterTable
ALTER TABLE `users`
    ADD COLUMN `must_change_password` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `failed_login_count` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `locked_until` DATETIME(3) NULL;

-- Bảng persons trước P1 chỉ có dữ liệu giả: điền số tạm theo id rồi mới bắt buộc.
ALTER TABLE `persons`
    ADD COLUMN `national_id` CHAR(12) NULL,
    ADD COLUMN `deactivated_at` DATETIME(3) NULL;
UPDATE `persons` SET `national_id` = LPAD(`id`, 12, '0');
ALTER TABLE `persons` MODIFY `national_id` CHAR(12) NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX `persons_national_id_key` ON `persons`(`national_id`);
