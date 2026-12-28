-- Đếm lần đăng nhập sai theo tên đăng nhập + địa chỉ IP thay cho khoá cả tài khoản.
CREATE TABLE `login_attempts` (
    `username` VARCHAR(64) NOT NULL,
    `ip` VARCHAR(64) NOT NULL,
    `failed_count` INTEGER NOT NULL,
    `counted_at` DATETIME(3) NOT NULL,

    INDEX `login_attempts_counted_at_idx`(`counted_at`),
    PRIMARY KEY (`username`, `ip`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `users` DROP COLUMN `failed_login_count`,
    DROP COLUMN `locked_until`;
