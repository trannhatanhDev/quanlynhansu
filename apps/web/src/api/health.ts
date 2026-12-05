import { healthSchema, type Health } from '@qlns/shared';

export async function fetchHealth(): Promise<Health> {
  const response = await fetch('/api/health');
  // 503 vẫn kèm nội dung health hợp lệ.
  if (!response.ok && response.status !== 503) throw new Error('Không kết nối được máy chủ.');
  return healthSchema.parse(await response.json());
}
