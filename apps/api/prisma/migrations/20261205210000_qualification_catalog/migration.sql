-- CreateTable
CREATE TABLE `qualifications` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(64) NOT NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `qualifications_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;


-- Danh mục khởi tạo; sau đó quản lý trên trang Quản trị.
INSERT INTO `qualifications` (`name`, `sort_order`, `updated_at`) VALUES
    ('PGS.TS.', 1, NOW(3)), ('TS.', 2, NOW(3)), ('ThS', 3, NOW(3)), ('KS', 4, NOW(3)), ('CN', 5, NOW(3));
-- Giá trị khác đang có trong hồ sơ được đưa vào danh mục để không bị mất.
INSERT IGNORE INTO `qualifications` (`name`, `sort_order`, `updated_at`)
    SELECT DISTINCT LEFT(`qualifications`, 64), 99, NOW(3) FROM `persons`
    WHERE `qualifications` IS NOT NULL AND `qualifications` <> '';
