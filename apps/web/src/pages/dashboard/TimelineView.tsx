import {
  MAX_UPLOAD_BYTES,
  UPLOAD_EXTENSIONS,
  formatVietnameseDate,
  type TimelineGap,
  type TimelineItem,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Empty,
  Flex,
  Popconfirm,
  Spin,
  Tag,
  Timeline,
  Typography,
  Upload,
} from 'antd';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { useCan, useSave } from '../../api/hooks';

interface TimelineData {
  personName: string;
  items: TimelineItem[];
  gaps: TimelineGap[];
}

type Entry =
  | { kind: 'item'; date: string; item: TimelineItem }
  | { kind: 'gap'; date: string; gap: TimelineGap };

/** Trục thời gian các giai đoạn giữ chức vụ, mới nhất ở trên; khoảng trống được đánh dấu riêng. */
export function TimelineView({
  personId,
  editable = false,
}: {
  personId: number;
  /** Được tải lên, xoá file minh chứng của từng lần bổ nhiệm. */
  editable?: boolean;
}) {
  const can = useCan();
  const upload = useSave(
    ({ appointmentId, file }: { appointmentId: number; file: File }) => {
      const body = new FormData();
      body.append('files', file);
      return api.post(`/appointments/${appointmentId}/files`, body);
    },
    { success: 'Đã tải lên.', invalidate: ['timeline'] },
  );
  const remove = useSave((id: number) => api.delete(`/files/${id}`), {
    success: 'Đã xoá file.',
    invalidate: ['timeline'],
  });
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
              </Typography.Text>
              <Flex vertical gap={2}>
                {item.files.map((f) => (
                  <Flex key={f.id} gap={4} align="center" wrap>
                    <Typography.Text>{f.originalName}</Typography.Text>
                    {can('file:export') && (
                      <Button
                        type="link"
                        size="small"
                        onClick={() => api.download(`/files/${f.id}`, f.originalName)}
                      >
                        Tải về
                      </Button>
                    )}
                    {editable && (
                      <Popconfirm title="Xoá file này?" onConfirm={() => remove.mutate(f.id)}>
                        <Button type="link" size="small" danger>
                          Xoá
                        </Button>
                      </Popconfirm>
                    )}
                  </Flex>
                ))}
                {editable && (
                  <Upload
                    showUploadList={false}
                    accept={UPLOAD_EXTENSIONS.map((e) => `.${e}`).join(',')}
                    beforeUpload={(file) => {
                      upload.mutate({ appointmentId: item.appointmentId, file });
                      return false;
                    }}
                  >
                    <Button size="small" loading={upload.isPending}>
                      Tải file minh chứng lên (tối đa {MAX_UPLOAD_BYTES / 1024 / 1024} MB)
                    </Button>
                  </Upload>
                )}
              </Flex>
            </Flex>
          ),
        };
      })}
    />
  );
}
