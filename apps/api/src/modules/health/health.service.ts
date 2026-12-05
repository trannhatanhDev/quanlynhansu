import type { Health } from '@qlns/shared';

export type DatabasePing = () => Promise<void>;

export async function checkHealth(pingDatabase: DatabasePing): Promise<Health> {
  try {
    await pingDatabase();
    return { status: 'ok', database: 'up' };
  } catch {
    return { status: 'degraded', database: 'down' };
  }
}
