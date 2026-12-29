-- Chuyên viên mặc định được xem quy hoạch. Quyền ADMIN đã bớt riêng cho từng người vẫn giữ nguyên.
INSERT INTO `role_permissions` (`role_id`, `permission_id`, `allow`, `created_at`, `updated_at`)
SELECT r.`id`, p.`id`, TRUE, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
FROM `roles` r
JOIN `permissions` p ON p.`resource` = 'planning' AND p.`action` = 'view'
WHERE r.`code` = 'SPECIALIST'
  AND NOT EXISTS (
    SELECT 1 FROM `role_permissions` x WHERE x.`role_id` = r.`id` AND x.`permission_id` = p.`id`
  );
