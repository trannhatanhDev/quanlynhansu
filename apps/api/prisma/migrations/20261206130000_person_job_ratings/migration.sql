
-- AlterTable
ALTER TABLE `persons` ADD COLUMN `job_code` VARCHAR(32) NULL,
    ADD COLUMN `job_title` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `person_ratings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `person_id` INTEGER NOT NULL,
    `year` INTEGER NOT NULL,
    `rating` ENUM('HTXSNV', 'HTTNV', 'HTNV', 'KHTNV') NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `person_ratings_person_id_year_key`(`person_id`, `year`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `person_ratings` ADD CONSTRAINT `person_ratings_person_id_fkey` FOREIGN KEY (`person_id`) REFERENCES `persons`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

