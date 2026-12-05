-- Đưa cách ghi cũ về danh mục trình độ. So sánh không phân biệt hoa thường.
UPDATE `persons` SET `qualifications` = 'PGS.TS.' WHERE REPLACE(REPLACE(`qualifications`, ' ', ''), '.', '') = 'PGSTS' OR `qualifications` = 'Phó giáo sư, Tiến sĩ';
UPDATE `persons` SET `qualifications` = 'TS.' WHERE REPLACE(REPLACE(`qualifications`, ' ', ''), '.', '') = 'TS' OR `qualifications` = 'Tiến sĩ';
UPDATE `persons` SET `qualifications` = 'ThS' WHERE REPLACE(REPLACE(`qualifications`, ' ', ''), '.', '') = 'ThS' OR `qualifications` = 'Thạc sĩ';
UPDATE `persons` SET `qualifications` = 'KS' WHERE REPLACE(REPLACE(`qualifications`, ' ', ''), '.', '') = 'KS' OR `qualifications` = 'Kỹ sư';
UPDATE `persons` SET `qualifications` = 'CN' WHERE REPLACE(REPLACE(`qualifications`, ' ', ''), '.', '') = 'CN' OR `qualifications` = 'Cử nhân';
