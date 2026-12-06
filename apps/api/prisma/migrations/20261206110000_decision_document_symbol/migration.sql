-- AlterTable
ALTER TABLE `appointments` ADD COLUMN `decision_symbol` VARCHAR(64) NULL;

-- AlterTable
ALTER TABLE `documents` ADD COLUMN `symbol` VARCHAR(64) NULL;
