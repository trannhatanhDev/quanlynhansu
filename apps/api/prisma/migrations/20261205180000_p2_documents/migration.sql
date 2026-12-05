-- DropForeignKey
ALTER TABLE `documents` DROP FOREIGN KEY `documents_case_id_fkey`;

-- AlterTable
ALTER TABLE `documents` ADD COLUMN `appointment_id` INTEGER NOT NULL,
    MODIFY `case_id` INTEGER NULL;

-- AlterTable
ALTER TABLE `persons` ADD COLUMN `academic_title` VARCHAR(64) NULL;

-- CreateIndex
CREATE INDEX `documents_appointment_id_idx` ON `documents`(`appointment_id`);

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_case_id_fkey` FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_appointment_id_fkey` FOREIGN KEY (`appointment_id`) REFERENCES `appointments`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

