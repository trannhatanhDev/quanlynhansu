-- Quyền xoá hồ sơ cá nhân, lần bổ nhiệm (mặc định Chuyên viên; ADMIN luôn có).
INSERT INTO `permissions` (`resource`, `action`, `name`, `created_at`, `updated_at`)
SELECT 'person', 'delete', 'Xoá hồ sơ cá nhân, lần bổ nhiệm', CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `resource` = 'person' AND `action` = 'delete');

INSERT INTO `role_permissions` (`role_id`, `permission_id`, `allow`, `created_at`, `updated_at`)
SELECT r.`id`, p.`id`, TRUE, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
FROM `roles` r
JOIN `permissions` p ON p.`resource` = 'person' AND p.`action` = 'delete'
WHERE r.`code` IN ('ADMIN', 'SPECIALIST')
  AND NOT EXISTS (
    SELECT 1 FROM `role_permissions` x WHERE x.`role_id` = r.`id` AND x.`permission_id` = p.`id`
  );
