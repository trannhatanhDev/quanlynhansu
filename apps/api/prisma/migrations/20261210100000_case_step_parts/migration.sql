-- Mục con của bước (văn bản đầu vào, soạn văn bản, ban hành, minh chứng): chuyên viên tick Hoàn thành hoặc Bỏ qua.
CREATE TABLE `case_step_parts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `case_step_id` INTEGER NOT NULL,
    `part` VARCHAR(16) NOT NULL,
    `state` VARCHAR(16) NOT NULL,
    `note` TEXT NULL,
    `done_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `case_step_parts_case_step_id_part_key`(`case_step_id`, `part`),
    INDEX `case_step_parts_done_by_fkey`(`done_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `case_step_parts` ADD CONSTRAINT `case_step_parts_case_step_id_fkey` FOREIGN KEY (`case_step_id`) REFERENCES `case_steps`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `case_step_parts` ADD CONSTRAINT `case_step_parts_done_by_fkey` FOREIGN KEY (`done_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
