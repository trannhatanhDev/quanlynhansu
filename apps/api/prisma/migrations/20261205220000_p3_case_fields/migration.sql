-- AlterTable
ALTER TABLE `case_steps` ADD COLUMN `output_date` DATE NULL,
    ADD COLUMN `output_number` VARCHAR(64) NULL;

-- AlterTable
ALTER TABLE `cases` ADD COLUMN `open_note` TEXT NULL;

