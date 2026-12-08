ALTER TABLE `qualifications` ADD COLUMN `full_name` VARCHAR(191) NULL;

-- Điền sẵn cho các viết tắt quen thuộc; quản trị viên sửa được ở trang Quản trị.
UPDATE `qualifications` SET `full_name` = 'Giáo sư, Tiến sĩ' WHERE `name` = 'GS.TS.' AND `full_name` IS NULL;
UPDATE `qualifications` SET `full_name` = 'Phó giáo sư, Tiến sĩ' WHERE `name` = 'PGS.TS.' AND `full_name` IS NULL;
UPDATE `qualifications` SET `full_name` = 'Tiến sĩ khoa học' WHERE `name` = 'TSKH.' AND `full_name` IS NULL;
UPDATE `qualifications` SET `full_name` = 'Tiến sĩ' WHERE `name` = 'TS.' AND `full_name` IS NULL;
UPDATE `qualifications` SET `full_name` = 'Thạc sĩ' WHERE `name` = 'ThS.' AND `full_name` IS NULL;
UPDATE `qualifications` SET `full_name` = 'Thạc sĩ' WHERE `name` = 'ThS' AND `full_name` IS NULL;
UPDATE `qualifications` SET `full_name` = 'Cử nhân' WHERE `name` = 'CN' AND `full_name` IS NULL;
UPDATE `qualifications` SET `full_name` = 'Cử nhân' WHERE `name` = 'CN.' AND `full_name` IS NULL;
UPDATE `qualifications` SET `full_name` = 'Kỹ sư' WHERE `name` = 'KS' AND `full_name` IS NULL;
UPDATE `qualifications` SET `full_name` = 'Kỹ sư' WHERE `name` = 'KS.' AND `full_name` IS NULL;
