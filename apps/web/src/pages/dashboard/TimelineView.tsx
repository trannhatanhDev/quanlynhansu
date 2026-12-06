import { formatVietnameseDate, type TimelineGap, type TimelineItem } from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import { Alert, Empty, Flex, Spin, Tag, Timeline, Typography } from 'antd';
import { Link } from 'react-router';
import { api } from '../../api/client';

interface TimelineData {
  personName: string;
  items: TimelineItem[];
  gaps: TimelineGap[];
}

type Entry =
  | { kind: 'item'; date: string; item: TimelineItem }
  | { kind: 'gap'; date: string; gap: TimelineGap };

/** Trục thời gian các giai đoạn giữ chức vụ, mới nhất ở trên; khoảng trống được đánh dấu riêng. */
export function TimelineView({ personId }: { personId: number }) {
  const { data, error, isLoading } = useQuery({
    queryKey: ['timeline', personId],
    queryFn: () => api.get<TimelineData>(`/dashboard/timeline/${personId}`),
  });
  if (error) return <Alert type="error" showIcon title={error.message} />;
  if (isLoading || !data) return <Spin />;
  if (data.items.length === 0) return <Empty description="Chưa có lịch sử giữ chức vụ" />;

  const entries: Entry[] = [
    ...data.items.map((item) => ({ kind: 'item' as const, date: item.startDate, item })),
    ...data.gaps.map((gap) => ({ kind: 'gap' as const, date: gap.from, gap })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <Timeline
      items={entries.map((entry) => {
        if (entry.kind === 'gap') {
          return {
            color: 'red',
            content: (
              <Typography.Text type="danger">
                Khoảng trống {entry.gap.days} ngày: {formatVietnameseDate(entry.gap.from)} –{' '}
                {formatVietnameseDate(entry.gap.to)}
              </Typography.Text>
            ),
          };
        }
        const { item } = entry;
        return {
          color: item.status === 'ACTIVE' ? 'green' : 'gray',
          content: (
            <Flex vertical gap={2}>
              <Flex gap={8} wrap align="center">
                <Typography.Text strong>
                  {item.positionName} – {item.unitName}
                </Typography.Text>
                {item.status === 'ACTIVE' ? (
                  <Tag color="green">Đang giữ</Tag>
                ) : (
                  <Tag>Đã kết thúc</Tag>
                )}
                {item.concurrent && <Tag color="purple">Kiêm nhiệm</Tag>}
                {item.caseStatus && (
                  <Link to={`/bo-nhiem-lai/${item.appointmentId}`}>
                    <Tag color="blue">Đang làm quy trình (bước {item.currentStep})</Tag>
                  </Link>
                )}
              </Flex>
              <Typography.Text>
                {formatVietnameseDate(item.startDate)} – {formatVietnameseDate(item.endDate)}
                {item.termLabel ? ` (nhiệm kỳ ${item.termLabel})` : ''}
              </Typography.Text>
              <Typography.Text type="secondary">
                Quyết định {[item.decisionNo, item.decisionSymbol].filter(Boolean).join('/')} ngày{' '}
                {formatVietnameseDate(item.decisionDate)}
                {item.files.length > 0 && ` · ${item.files.length} file minh chứng`}
              </Typography.Text>
            </Flex>
          ),
        };
      })}
    />
  );
}
