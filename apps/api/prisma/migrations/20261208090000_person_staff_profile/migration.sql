-- Hồ sơ CBVC: thông tin Đảng, lý luận chính trị, ngoại ngữ, tin học, quản lý nhà nước.
ALTER TABLE `persons`
  ADD COLUMN `party_member` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `party_join_date` DATE NULL,
  ADD COLUMN `party_official_date` DATE NULL,
  ADD COLUMN `political_theory` ENUM('SO_CAP', 'TRUNG_CAP', 'CAO_CAP', 'CU_NHAN') NULL,
  ADD COLUMN `foreign_language` VARCHAR(191) NULL,
  ADD COLUMN `informatics` VARCHAR(191) NULL,
  ADD COLUMN `state_management` VARCHAR(191) NULL;
