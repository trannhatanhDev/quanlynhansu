import { ALERT_LEVEL_LABELS, type AlertLevel } from '@qlns/shared';

/** Nhãn mức cảnh báo: một bộ màu dùng chung cho mọi trang, càng gấp màu càng đậm (styles.css). */
export function LevelTag({ level }: { level: AlertLevel }) {
  return <span className={`chip level-${level.toLowerCase()}`}>{ALERT_LEVEL_LABELS[level]}</span>;
}
