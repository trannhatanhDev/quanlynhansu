-- AlterTable
ALTER TABLE `cases` ADD COLUMN `new_term_years` INTEGER NULL,
    ADD COLUMN `new_end_date` DATE NULL,
    ADD COLUMN `new_term_label` VARCHAR(32) NULL,
    ADD COLUMN `result_appointment_id` INTEGER NULL;
