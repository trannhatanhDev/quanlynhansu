-- Thêm cấp trên cùng: Đại học Đà Nẵng (nếu chưa có).
INSERT INTO `units` (`name`, `short_name`, `parent_id`, `created_at`, `updated_at`)
SELECT 'Đại học Đà Nẵng', 'ĐHĐN', NULL, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
WHERE NOT EXISTS (SELECT 1 FROM `units` WHERE `short_name` = 'ĐHĐN' AND `deleted_at` IS NULL);

-- Trường Đại học Sư phạm Kỹ thuật (đơn vị gốc hiện có) trở thành đơn vị con của ĐHĐN.
UPDATE `units`
SET `parent_id` = (SELECT `id` FROM (SELECT `id` FROM `units` WHERE `short_name` = 'ĐHĐN' AND `deleted_at` IS NULL ORDER BY `id` LIMIT 1) AS `dhdn`)
WHERE `parent_id` IS NULL
  AND `deleted_at` IS NULL
  AND `short_name` <> 'ĐHĐN'
  AND (`name` LIKE '%Sư phạm Kỹ thuật%' OR `short_name` IN ('SPKT', 'ĐHSPKT', 'ĐH SPKT'));
