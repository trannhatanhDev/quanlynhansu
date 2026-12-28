-- Quy trình bổ nhiệm mới.
ALTER TABLE `appointments` MODIFY COLUMN `status` ENUM('ACTIVE', 'ENDED', 'PROPOSED') NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE `cases` ADD COLUMN `replaced_appointments` JSON NULL;
ALTER TABLE `templates` ADD COLUMN `case_type` ENUM('REAPPOINT', 'NEW') NOT NULL DEFAULT 'REAPPOINT';
