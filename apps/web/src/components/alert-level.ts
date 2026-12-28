import type { AlertLevel } from '@qlns/shared';

export const LEVEL_COLORS: Record<AlertLevel, string> = {
  PREPARE: 'blue',
  NOTIFY: 'gold',
  URGENT: 'orange',
  OVERDUE: 'red',
};
