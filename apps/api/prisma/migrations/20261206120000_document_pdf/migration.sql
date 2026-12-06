
-- AlterTable
ALTER TABLE `documents` ADD COLUMN `pdf_file_id` INTEGER NULL,
    ADD COLUMN `step_no` INTEGER NULL;

-- AddForeignKey
ALTER TABLE `documents` ADD CONSTRAINT `documents_pdf_file_id_fkey` FOREIGN KEY (`pdf_file_id`) REFERENCES `files`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

