-- Quyền xem nhật ký hệ thống (mặc định chỉ ADMIN; ADMIN gán thêm được cho người khác).
INSERT INTO `permissions` (`resource`, `action`, `name`, `created_at`, `updated_at`)
SELECT 'audit', 'view', 'Xem nhật ký hệ thống', CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `resource` = 'audit' AND `action` = 'view');
