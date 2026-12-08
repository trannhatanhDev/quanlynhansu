-- Đổi tên vai trò: Quản trị, Chuyên viên (Lãnh đạo giữ nguyên).
UPDATE `roles` SET `name` = 'Quản trị' WHERE `code` = 'ADMIN';
UPDATE `roles` SET `name` = 'Chuyên viên' WHERE `code` = 'SPECIALIST';
