-- Ý kiến cấp ủy bằng văn bản tính tỷ lệ đồng ý trên số có mặt (đã xác nhận với người dùng).
UPDATE `meeting_types` SET `ratio_base` = 'PRESENT' WHERE `code` = 'PARTY_COMMITTEE' AND `ratio_base` IS NULL;
