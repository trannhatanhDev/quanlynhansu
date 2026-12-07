/** Phần đầu trang tổng quan: thẻ số liệu, thống kê theo tháng, trạng thái nhiệm kỳ, cơ cấu. */
import {
  ALERT_FLAG_LABELS,
  ALERT_LEVEL_LABELS,
  type AlertRow,
  type CountItem,
  type DashboardOverview,
} from '@qlns/shared';
import { Avatar, Button, Card, Col, Empty, Row, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { initials } from '../../layout/icons';
import { PALETTE } from './Charts';
import { DataTable } from '../../components/DataTable';

export type KpiFilter = 'all' | 'expiring' | 'overdue' | 'inProgress' | 'retirement';

type Tone = 'good' | 'warn' | 'bad' | 'plain';

function Kpi(props: {
  title: string;
  value: number;
  unit: string;
  chip: string;
  tone: Tone;
  onClick?: () => void;
}) {
  return (
    <Col xs={24} sm={12} xl={6}>
      <Card
        className={props.onClick ? 'kpi kpi-clickable' : 'kpi'}
        hoverable={!!props.onClick}
        onClick={props.onClick}
      >
        <div className="kpi-head">
          <span>{props.title}</span>
          <span className={`chip chip-${props.tone}`}>{props.chip}</span>
        </div>
        <div className="kpi-value">{props.value.toLocaleString('vi-VN')}</div>
        <div className="muted">{props.unit}</div>
      </Card>
    </Col>
  );
}

export function KpiRow({
  cards,
  onOpen,
}: {
  cards: DashboardOverview['cards'];
  onOpen: (filter: KpiFilter) => void;
}) {
  return (
    <Row gutter={[16, 16]}>
      <Kpi
        title="Giữ chức vụ"
        value={cards.total}
        unit="người"
        chip={`${cards.reappointedThisYear} BN lại năm nay`}
        tone="good"
      />
      <Kpi
        title="Sắp hết nhiệm kỳ"
        value={cards.expiring}
        unit="lượt bổ nhiệm"
        chip={`${cards.retirementClose} diện kéo dài`}
        tone="warn"
        onClick={() => onOpen('expiring')}
      />
      <Kpi
        title="Đang bổ nhiệm lại"
        value={cards.inProgress}
        unit="hồ sơ"
        chip="đang xử lý"
        tone="plain"
        onClick={() => onOpen('inProgress')}
      />
      <Kpi
        title="Quá hạn"
        value={cards.overdue}
        unit="lượt bổ nhiệm"
        chip={cards.overdue > 0 ? 'cần xử lý' : 'không có'}
        tone={cards.overdue > 0 ? 'bad' : 'good'}
        onClick={() => onOpen('overdue')}
      />
    </Row>
  );
}

/** Cột nhạt: số lượt hết nhiệm kỳ trong tháng; cột đậm: phần đã giải quyết xong. */
export function MonthlyStatistics({ trend }: { trend: DashboardOverview['trend'] }) {
  const NEXT = 'next';
  const [period, setPeriod] = useState(NEXT);
  const [hover, setHover] = useState<number>();
  // Chỉ cho chọn năm có đủ 12 tháng dữ liệu.
  const years = [...new Set(trend.map((p) => p.label.slice(3)))].filter(
    (y) => trend.filter((p) => p.label.endsWith(y)).length === 12,
  );
  const now = trend.findIndex((p) => p.current);
  const months =
    period === NEXT ? trend.slice(now, now + 12) : trend.filter((p) => p.label.endsWith(period));
  const max = Math.max(...months.map((p) => p.total), 0);
  // Trục chia 4 khoảng đều, số nguyên.
  const ceiling = Math.max(4, Math.ceil(max / 4) * 4);
  const currentIndex = months.findIndex((p) => p.current);
  const marked = hover ?? (currentIndex >= 0 ? currentIndex : undefined);

  return (
    <Card
      title="Thống kê hết nhiệm kỳ theo tháng"
      extra={
        <Select
          aria-label="Khoảng thống kê"
          value={period}
          onChange={setPeriod}
          options={[
            { value: NEXT, label: '12 tháng tới' },
            ...years.map((y) => ({ value: y, label: `Năm ${y}` })),
          ]}
          style={{ width: 150 }}
        />
      }
    >
      <div className="legend" style={{ justifyContent: 'flex-end' }}>
        <span>
          <span className="swatch" style={{ background: 'var(--qlns-primary-soft)' }} />
          Hết nhiệm kỳ
        </span>
        <span>
          <span className="swatch" style={{ background: 'var(--qlns-primary)' }} />
          Đã giải quyết
        </span>
      </div>
      <div className="months">
        <div className="months-axis">
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} style={{ bottom: i * 50 }}>
              {(ceiling / 4) * i}
            </span>
          ))}
        </div>
        <div className="months-plot">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="months-grid" style={{ top: i * 50 }} />
          ))}
          {months.map((p, i) => (
            <div
              key={p.label}
              className={p.current ? 'month month-current' : 'month'}
              title={`Tháng ${p.label}: ${p.total} hết nhiệm kỳ, ${p.ended} đã giải quyết`}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(undefined)}
            >
              <div className="month-bars">
                <div className="month-total" style={{ height: (p.total / ceiling) * 200 }} />
                <div className="month-done" style={{ height: (p.ended / ceiling) * 200 }} />
                {marked === i && p.total > 0 && (
                  <div className="month-bubble" style={{ bottom: (p.total / ceiling) * 200 + 6 }}>
                    {p.ended}/{p.total}
                  </div>
                )}
              </div>
              <div className="month-label">
                T{Number(p.label.slice(0, 2))}
                {/* Ghi năm ở cột đầu và tháng 1 khi khoảng xem vắt qua hai năm. */}
                {period === NEXT && (i === 0 || p.label.startsWith('01')) && `/${p.label.slice(5)}`}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

const TONE_OF_LEVEL: Record<string, Tone> = {
  PREPARE: 'plain',
  NOTIFY: 'warn',
  URGENT: 'warn',
  OVERDUE: 'bad',
};

export function TermStatusTable({
  rows,
  loading,
  onShowAll,
}: {
  rows: AlertRow[];
  loading: boolean;
  onShowAll: () => void;
}) {
  return (
    <Card
      title="Trạng thái nhiệm kỳ"
      style={{ height: '100%' }}
      extra={<Button onClick={onShowAll}>Xem tất cả ({rows.length})</Button>}
    >
      <DataTable<AlertRow>
        rowKey="appointmentId"
        loading={loading}
        dataSource={rows.slice(0, 5)}
        pagination={false}
        scroll={{ x: true }}
        locale={{ emptyText: 'Không có trường hợp nào cần chú ý' }}
        columns={[
          {
            title: 'Họ và tên',
            render: (_, r) => (
              <div className="avatar-cell">
                <Avatar style={{ background: '#e6defc', color: '#3d1fb0', flex: 'none' }}>
                  {initials(r.fullName)}
                </Avatar>
                <Link to={`/bo-nhiem-lai/${r.appointmentId}`}>{r.fullName}</Link>
              </div>
            ),
          },
          { title: 'Đơn vị', dataIndex: 'unitName' },
          {
            title: 'Còn lại',
            dataIndex: 'daysLeft',
            render: (d: number) => (d < 0 ? `Quá ${-d} ngày` : `${d} ngày`),
          },
          {
            title: 'Trạng thái',
            render: (_, r) => (
              <span className={`chip chip-${r.level ? TONE_OF_LEVEL[r.level] : 'plain'}`}>
                {r.level
                  ? ALERT_LEVEL_LABELS[r.level]
                  : r.flags.map((f) => ALERT_FLAG_LABELS[f]).join(', ')}
              </span>
            ),
          },
        ]}
      />
    </Card>
  );
}

/** Vành khuyên cơ cấu giới tính của người đang giữ chức vụ. */
export function GenderComposition({ items }: { items: CountItem[] }) {
  // Màu gắn với giới tính, không đổi theo thứ tự số lượng.
  const colors: Record<string, string> = { Nam: PALETTE[1]!, Nữ: PALETTE[0]! };
  const sum = items.reduce((total, i) => total + i.count, 0);
  const radius = 70;
  const circumference = 2 * Math.PI * radius;
  let used = 0;
  const parts = items
    .filter((i) => i.count > 0)
    .map((i) => {
      const share = i.count / sum;
      const start = used;
      used += share;
      return { ...i, share, start, color: colors[i.label] ?? '#9aa1ad' };
    });

  return (
    <Card title="Cơ cấu giới tính" style={{ height: '100%' }}>
      {sum === 0 ? (
        <Empty description="Chưa có dữ liệu" />
      ) : (
        <>
          <div className="ring">
            <svg width="180" height="180" viewBox="0 0 180 180" role="img" aria-label="Cơ cấu">
              <g transform="rotate(-90 90 90)">
                {parts.map((p) => (
                  <circle
                    key={p.label}
                    cx="90"
                    cy="90"
                    r={radius}
                    fill="none"
                    stroke={p.color}
                    strokeWidth="24"
                    strokeDasharray={`${Math.max(p.share * circumference - (parts.length > 1 ? 2 : 0), 0)} ${circumference}`}
                    strokeDashoffset={-p.start * circumference}
                  >
                    <title>{`${p.label}: ${p.count} người`}</title>
                  </circle>
                ))}
              </g>
            </svg>
            {parts
              .filter((p) => p.share >= 0.08)
              .map((p) => {
                const angle = (p.start + p.share / 2) * 2 * Math.PI - Math.PI / 2;
                return (
                  <span
                    key={p.label}
                    className="ring-chip"
                    style={{
                      left: 110 + radius * Math.cos(angle),
                      top: 100 + radius * Math.sin(angle),
                    }}
                  >
                    {Math.round(p.share * 100)}%
                  </span>
                );
              })}
          </div>
          <div className="legend" style={{ justifyContent: 'center', marginTop: 8 }}>
            {parts.map((p) => (
              <span key={p.label}>
                <span className="swatch" style={{ background: p.color }} />
                {p.label}: {p.count}
              </span>
            ))}
          </div>
          <div className="muted" style={{ textAlign: 'center', marginTop: 8 }}>
            Tổng {sum} người giữ chức vụ
          </div>
        </>
      )}
    </Card>
  );
}
