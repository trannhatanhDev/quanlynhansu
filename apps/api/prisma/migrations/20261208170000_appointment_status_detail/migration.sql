ALTER TABLE `appointments`
  ADD COLUMN `status_detail` ENUM('IN_PROCESS', 'CONTINUING', 'OTHER') NULL,
  ADD COLUMN `status_text` VARCHAR(191) NULL;
