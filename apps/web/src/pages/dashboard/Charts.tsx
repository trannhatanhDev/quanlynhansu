import type { CountItem, TrendPoint } from '@qlns/shared';
import { Empty, Flex, Typography } from 'antd';
import { useState, type KeyboardEvent } from 'react';

/** Bảng màu dùng chung cho biểu đồ (đã kiểm tra phân biệt được với người mù màu). */
export const PALETTE = ['#2458e0', '#e8710a', '#17a679', '#8b3fd1', '#b58900', '#d6409f'];
const OTHER_COLOR = '#9aa1ad';

/** Giữ 5 nhóm lớn nhất, gộp phần còn lại để không phải lặp màu. */
function foldItems(items: CountItem[]): CountItem[] {
  if (items.length <= PALETTE.length) return items;
  const sorted = [...items].sort((a, b) => b.count - a.count);
  return [
    ...sorted.slice(0, 5),
    { label: 'Khác', count: sorted.slice(5).reduce((sum, i) => sum + i.count, 0) },
  ];
}
const colorOf = (label: string, index: number) =>
  label === 'Khác' ? OTHER_COLOR : PALETTE[index % PALETTE.length]!;

const total = (items: CountItem[]) => items.reduce((sum, i) => sum + i.count, 0);

/** Bấm vào một phần của biểu đồ: `value` là nhãn được bấm, `other` là nhóm gộp "Khác". */
export type SelectPart = (part: { value: string[]; other?: boolean }) => void;

/** Cho phép bấm bằng chuột hoặc phím Enter, dấu cách trên phần tử vẽ của biểu đồ. */
export const pressable = (label: string, onPress?: () => void) =>
  onPress
    ? {
        role: 'button',
        tabIndex: 0,
        'aria-label': `${label}. Bấm để xem danh sách`,
        className: 'chart-press',
        onClick: onPress,
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          onPress();
        },
      }
    : {};

/** Biểu đồ tròn (donut) kèm chú giải; rê chuột vào lát hoặc dòng chú giải để xem chi tiết. */
export function DonutChart({
  items: all,
  empty,
  onSelect,
}: {
  items: CountItem[];
  empty?: string;
  onSelect?: SelectPart;
}) {
  const items = foldItems(all);
  const [active, setActive] = useState<number>();
  const sum = total(items);
  if (sum === 0) return <Empty description={empty ?? 'Chưa có dữ liệu'} />;

  const size = 190;
  const radius = 72;
  const stroke = 30;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const visible = items.filter((i) => i.count > 0);
  const press = (item: CountItem) =>
    onSelect && item.count > 0
      ? () =>
          items !== all && item.label === 'Khác'
            ? onSelect({ value: items.slice(0, -1).map((i) => i.label), other: true })
            : onSelect({ value: [item.label] })
      : undefined;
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
                stroke={colorOf(item.label, index)}
                strokeWidth={active === index ? stroke + 6 : stroke}
                strokeDasharray={`${Math.max(length - (visible.length > 1 ? 2 : 0), 0)} ${circumference}`}
                strokeDashoffset={-offset}
                style={{
                  transition: 'stroke-width .15s',
                  cursor: onSelect ? 'pointer' : 'default',
                }}
                // Bàn phím dùng dòng chú giải bên cạnh.
                onClick={press(item)}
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
        <text x="50%" y="60%" textAnchor="middle" fontSize="12" fill="#5b667a">
          {shown ? `${Math.round((shown.count / sum) * 100)}%` : 'Tổng'}
        </text>
      </svg>
      <Flex vertical gap={4} style={{ minWidth: 150 }}>
        {items.map((item, index) => (
          <Flex
            key={item.label}
            align="center"
            gap={8}
            style={{ opacity: active === undefined || active === index ? 1 : 0.45 }}
            {...pressable(`${item.label}: ${item.count}`, press(item))}
            onMouseEnter={() => setActive(index)}
            onMouseLeave={() => setActive(undefined)}
          >
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                background: colorOf(item.label, index),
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
  color = '#2458e0',
  empty,
  onSelect,
}: {
  items: CountItem[];
  color?: string;
  empty?: string;
  onSelect?: SelectPart;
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
      // Có phần tử bấm được bên trong thì không dùng role="img".
      role={onSelect ? 'group' : 'img'}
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
          <g
            key={item.label}
            {...pressable(
              `${item.label}: ${item.count}`,
              onSelect && item.count > 0 ? () => onSelect({ value: [item.label] }) : undefined,
            )}
          >
            {/* Vùng bấm cả cột, kể cả khi cột thấp. */}
            <rect x={x} y={top} width={w} height={plot + 22} fill="transparent" />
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
              fill="#5b667a"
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
export function BarList({
  items,
  empty,
  onSelect,
}: {
  items: CountItem[];
  empty?: string;
  onSelect?: SelectPart;
}) {
  const max = Math.max(1, ...items.map((i) => i.count));
  if (items.every((i) => i.count === 0)) return <Empty description={empty ?? 'Chưa có dữ liệu'} />;
  return (
    <Flex vertical gap={8}>
      {items.map((item) => (
        <div
          key={item.label}
          {...pressable(
            `${item.label}: ${item.count}`,
            onSelect && item.count > 0 ? () => onSelect({ value: [item.label] }) : undefined,
          )}
        >
          <Flex justify="space-between">
            <Typography.Text>{item.label}</Typography.Text>
            <Typography.Text strong>{item.count}</Typography.Text>
          </Flex>
          <div style={{ background: '#f0f0f0', borderRadius: 6, height: 10 }}>
            <div
              style={{
                width: `${(item.count / max) * 100}%`,
                background: PALETTE[0],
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

/** Màn hình hẹp: cuộn biểu đồ tới gần tháng hiện tại khi vừa mở. */
const scrollToCurrent = (box: HTMLDivElement | null) => {
  if (box) box.scrollLeft = box.scrollWidth * Number(box.dataset.current) - box.clientWidth / 3;
};

/** Biểu đồ đường: tổng số lần hết nhiệm kỳ theo tháng và phần đã kết thúc; đường đứt đánh dấu tháng hiện tại. */
export function TrendChart({ points, onSelect }: { points: TrendPoint[]; onSelect?: SelectPart }) {
  const max = Math.max(...points.map((p) => p.total), 0);
  if (max === 0) return <Empty description="Chưa có dữ liệu hết nhiệm kỳ trong giai đoạn này" />;
  const step = 26;
  const left = 30;
  const top = 16;
  const plot = 150;
  const width = left + points.length * step + 10;
  const height = top + plot + 36;
  const ceiling = Math.max(max, 4);
  const x = (i: number) => left + i * step + step / 2;
  const y = (v: number) => top + plot - (v / ceiling) * plot;
  const line = (pick: (p: TrendPoint) => number) =>
    points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${y(pick(p))}`).join(' ');
  const area = `${line((p) => p.total)} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const currentIndex = points.findIndex((p) => p.current);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((g) => Math.round(g * ceiling));

  return (
    <div>
      <div
        ref={scrollToCurrent}
        data-current={Math.max(x(currentIndex), 0) / width}
        style={{ overflowX: 'auto' }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          style={{ minWidth: 760, display: 'block' }}
          role={onSelect ? 'group' : 'img'}
          aria-label="Biểu đồ đường"
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={left} x2={width - 6} y1={y(t)} y2={y(t)} stroke="#f0f0f0" />
              <text x={left - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="#5b667a">
                {t}
              </text>
            </g>
          ))}
          {currentIndex >= 0 && (
            <g>
              <line
                x1={x(currentIndex)}
                x2={x(currentIndex)}
                y1={top}
                y2={top + plot}
                stroke="#fa541c"
                strokeDasharray="4 3"
              />
              <text
                x={x(currentIndex)}
                y={top - 4}
                textAnchor="middle"
                fontSize="10"
                fill="#c2410c"
              >
                Hiện tại
              </text>
            </g>
          )}
          <path d={area} fill="#2458e0" opacity="0.08" />
          <path
            d={line((p) => p.total)}
            fill="none"
            stroke="#2458e0"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <path
            d={line((p) => p.ended)}
            fill="none"
            stroke="#17b890"
            strokeWidth="2"
            strokeDasharray="5 3"
          />
          {points.map((p, i) => (
            <g
              key={p.label}
              {...pressable(
                `Tháng ${p.label}: ${p.total} lần hết nhiệm kỳ`,
                onSelect && p.total > 0 ? () => onSelect({ value: [p.label] }) : undefined,
              )}
            >
              <rect x={x(i) - step / 2} y={top} width={step} height={plot} fill="transparent" />
              <circle
                cx={x(i)}
                cy={y(p.total)}
                r={p.current ? 4.5 : 3.2}
                fill="#2458e0"
                stroke="#fff"
                strokeWidth="1.5"
              >
                <title>{`${p.label}: ${p.total} lần hết nhiệm kỳ, ${p.ended} đã kết thúc`}</title>
              </circle>
              {i % 3 === 0 && (
                <text x={x(i)} y={top + plot + 16} textAnchor="middle" fontSize="10" fill="#5b667a">
                  {p.label}
                </text>
              )}
            </g>
          ))}
        </svg>
      </div>
      <Flex gap="4px 16px" justify="center" wrap>
        <Flex align="center" gap={6}>
          <span style={{ width: 18, height: 3, background: '#2458e0', display: 'inline-block' }} />
          <Typography.Text>Hết nhiệm kỳ</Typography.Text>
        </Flex>
        <Flex align="center" gap={6}>
          <span
            style={{
              width: 18,
              height: 0,
              borderTop: '2px dashed #17b890',
              display: 'inline-block',
            }}
          />
          <Typography.Text>Đã kết thúc (bổ nhiệm lại hoặc thôi giữ chức vụ)</Typography.Text>
        </Flex>
      </Flex>
    </div>
  );
}
