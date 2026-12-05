-- Đổi tên hiển thị vai trò MANAGER; mã vai trò giữ nguyên.
UPDATE `roles` SET `name` = 'Lãnh đạo' WHERE `code` = 'MANAGER';
UPDATE `users` SET `full_name` = 'Lãnh đạo Mẫu'
    WHERE `username` = 'truongphong' AND `full_name` = 'Trưởng phòng Mẫu';
