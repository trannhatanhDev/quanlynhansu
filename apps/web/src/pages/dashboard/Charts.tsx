import type { CountItem } from '@qlns/shared';
import { Empty, Flex, Typography } from 'antd';
import { useState } from 'react';

/** Bảng màu dùng chung cho biểu đồ (đủ phân biệt, hợp giao diện Ant Design). */
export const PALETTE = [
  '#1677ff',
  '#52c41a',
  '#fa8c16',
  '#722ed1',
  '#13c2c2',
  '#eb2f96',
  '#faad14',
  '#2f54eb',
  '#a0d911',
  '#f5222d',
];

const total = (items: CountItem[]) => items.reduce((sum, i) => sum + i.count, 0);

/** Biểu đồ tròn (donut) kèm chú giải; rê chuột vào lát hoặc dòng chú giải để xem chi tiết. */
export function DonutChart({ items, empty }: { items: CountItem[]; empty?: string }) {
  const [active, setActive] = useState<number>();
  const sum = total(items);
  if (sum === 0) return <Empty description={empty ?? 'Chưa có dữ liệu'} />;

  const size = 190;
  const radius = 72;
  const stroke = 30;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const visible = items.filter((i) => i.count > 0);
  const shown = active !== undefined ? items[active] : undefined;

  return (
    <Flex align="center" justify="center" gap={24} wrap>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label="Biểu đồ tròn"
      >
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          {visible.map((item) => {
            const index = items.indexOf(item);
            const length = (item.count / sum) * circumference;
            const segment = (
              <circle
                key={item.label}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={PALETTE[index % PALETTE.length]}
                strokeWidth={active === index ? stroke + 6 : stroke}
                strokeDasharray={`${Math.max(length - (visible.length > 1 ? 2 : 0), 0)} ${circumference}`}
                strokeDashoffset={-offset}
                style={{ transition: 'stroke-width .15s', cursor: 'pointer' }}
                onMouseEnter={() => setActive(index)}
                onMouseLeave={() => setActive(undefined)}
              >
                <title>{`${item.label}: ${item.count} (${Math.round((item.count / sum) * 100)}%)`}</title>
              </circle>
            );
            offset += length;
            return segment;
          })}
        </g>
        <text x="50%" y="46%" textAnchor="middle" fontSize="26" fontWeight="600" fill="#262626">
          {shown ? shown.count : sum}
        </text>
        <text x="50%" y="60%" textAnchor="middle" fontSize="12" fill="#8c8c8c">
          {shown ? `${Math.round((shown.count / sum) * 100)}%` : 'Tổng'}
        </text>
      </svg>
      <Flex vertical gap={4} style={{ minWidth: 150 }}>
        {items.map((item, index) => (
          <Flex
            key={item.label}
            align="center"
            gap={8}
            style={{
              opacity: active === undefined || active === index ? 1 : 0.45,
              cursor: 'default',
            }}
            onMouseEnter={() => setActive(index)}
            onMouseLeave={() => setActive(undefined)}
          >
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                background: PALETTE[index % PALETTE.length],
                flex: 'none',
              }}
            />
            <Typography.Text style={{ flex: 1 }}>{item.label}</Typography.Text>
            <Typography.Text strong>{item.count}</Typography.Text>
          </Flex>
        ))}
      </Flex>
    </Flex>
  );
}

/** Biểu đồ cột đứng; mỗi cột ghi số ở trên đầu, rê chuột để xem chi tiết. */
export function ColumnChart({
  items,
  color = '#1677ff',
  empty,
}: {
  items: CountItem[];
  color?: string;
  empty?: string;
}) {
  const max = Math.max(...items.map((i) => i.count), 0);
  if (max === 0) return <Empty description={empty ?? 'Chưa có dữ liệu'} />;
  const step = 56;
  const plot = 150;
  const width = items.length * step + 16;
  const height = plot + 44;
  const top = 18;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      style={{
        maxHeight: 260,
        maxWidth: `${items.length * 80}px`,
        display: 'block',
        margin: '0 auto',
      }}
      role="img"
      aria-label="Biểu đồ cột"
    >
      {[0.25, 0.5, 0.75, 1].map((g) => (
        <line
          key={g}
          x1="8"
          x2={width - 8}
          y1={top + plot - g * plot}
          y2={top + plot - g * plot}
          stroke="#f0f0f0"
        />
      ))}
      <line x1="8" x2={width - 8} y1={top + plot} y2={top + plot} stroke="#d9d9d9" />
      {items.map((item, i) => {
        const h = (item.count / max) * plot;
        const x = 8 + i * step + 10;
        const w = step - 20;
        return (
          <g key={item.label}>
            <rect
              x={x}
              y={top + plot - h}
              width={w}
              height={Math.max(h, item.count ? 2 : 0)}
              rx="4"
              fill={color}
            >
              <title>{`${item.label}: ${item.count}`}</title>
            </rect>
            <text
              x={x + w / 2}
              y={top + plot - h - 5}
              textAnchor="middle"
              fontSize="12"
              fontWeight="600"
              fill="#262626"
            >
              {item.count > 0 ? item.count : ''}
            </text>
            <text
              x={x + w / 2}
              y={top + plot + 16}
              textAnchor="middle"
              fontSize="11"
              fill="#8c8c8c"
            >
              {item.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Thanh ngang cho danh sách dài (đơn vị, chức vụ) có màu theo bảng màu. */
export function BarList({ items, empty }: { items: CountItem[]; empty?: string }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  if (items.every((i) => i.count === 0)) return <Empty description={empty ?? 'Chưa có dữ liệu'} />;
  return (
    <Flex vertical gap={8}>
      {items.map((item, index) => (
        <div key={item.label}>
          <Flex justify="space-between">
            <Typography.Text>{item.label}</Typography.Text>
            <Typography.Text strong>{item.count}</Typography.Text>
          </Flex>
          <div style={{ background: '#f0f0f0', borderRadius: 6, height: 10 }}>
            <div
              style={{
                width: `${(item.count / max) * 100}%`,
                background: PALETTE[index % PALETTE.length],
                borderRadius: 6,
                height: 10,
                minWidth: item.count ? 6 : 0,
              }}
            />
          </div>
        </div>
      ))}
    </Flex>
  );
}
