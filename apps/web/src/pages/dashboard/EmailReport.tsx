import {
  EMAIL_STATUS_LABELS,
  RECENT_STEP_DAYS,
  formatVietnameseDate,
  type EmailLogItem,
  type EmailReportPreview,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Flex, Input, Modal, Spin, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../api/client';
import { useCan, useSave } from '../../api/hooks';
import { DataTable } from '../../components/DataTable';

const dateTime = (iso: string) => new Date(iso).toLocaleString('vi-VN');

const STATUS_COLOR = { QUEUED: 'default', SENDING: 'blue', SENT: 'green', FAILED: 'red' } as const;

/** Xem trước số liệu và người nhận, ghi chú thêm rồi xác nhận gửi. */
function SendModal({ onClose }: { onClose: () => void }) {
  const [selected, setSelected] = useState<number[] | null>(null);
  const [note, setNote] = useState('');
  const { data, error } = useQuery({
    queryKey: ['email-preview'],
    queryFn: () => api.get<EmailReportPreview>('/email-reports/preview'),
    // Số liệu chốt tại lúc bấm gửi; không dùng bản cũ trong bộ nhớ đệm.
    gcTime: 0,
  });
  const send = useSave(
    (input: { recipientIds: number[]; note: string }) => api.post('/email-reports', input),
    {
      success: 'Đã xếp hàng gửi email. Xem trạng thái ở Lịch sử gửi.',
      invalidate: ['email-history'],
      onDone: onClose,
    },
  );
  const recipients = data?.recipients ?? [];
  const recentSteps = data?.data.recentSteps ?? [];
  const chosen = selected ?? recipients.map((r) => r.id);
  return (
    <Modal
      keyboard={false}
      open
      width={760}
      title="Gửi email báo cáo cho Lãnh đạo"
      onCancel={onClose}
      destroyOnHidden
      footer={[
        <Button key="cancel" onClick={onClose}>
          Hủy
        </Button>,
        <Button
          key="send"
          type="primary"
          loading={send.isPending}
          disabled={!data?.mailerReady || chosen.length === 0}
          onClick={() => send.mutate({ recipientIds: chosen, note: note.trim() })}
        >
          Gửi email
        </Button>,
      ]}
    >
      {error && <Alert type="error" showIcon title={error.message} />}
      {!data && !error && <Spin />}
      {data && (
        <Flex vertical gap={12}>
          {!data.mailerReady && (
            <Alert
              type="warning"
              showIcon
              title="Máy chủ chưa cấu hình gửi email. Nhờ quản trị viên cấu hình SMTP rồi thử lại."
            />
          )}
          <div>
            <Typography.Text strong>Người nhận</Typography.Text>
            {recipients.length === 0 ? (
              <div className="muted">
                Không có Lãnh đạo nào có email và phụ trách đơn vị trong phạm vi của bạn.
              </div>
            ) : (
              <Checkbox.Group
                style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}
                value={chosen}
                onChange={(v) => setSelected(v as number[])}
                options={recipients.map((r) => ({
                  value: r.id,
                  label: `${r.fullName} <${r.email}>`,
                }))}
              />
            )}
          </div>
          <div>
            <Typography.Text type="secondary">
              Mỗi Lãnh đạo nhận một thư riêng, số liệu chỉ gồm các đơn vị người đó phụ trách. Phần
              xem trước dưới đây là toàn bộ phạm vi của bạn.
            </Typography.Text>
          </div>
          <div>
            <Typography.Text strong>Tiêu đề</Typography.Text>
            <div>{data.subject}</div>
          </div>
          <div>
            <Typography.Text strong>Nội dung</Typography.Text>
            <div className="muted">
              Phạm vi: {data.data.scopeLabel}. Số liệu chốt lúc {dateTime(data.data.snapshotAt)}.
            </div>
            <div>
              Đang giữ chức vụ <b>{data.data.cards.total}</b> · Sắp hết nhiệm kỳ{' '}
              <b>{data.data.cards.expiring}</b> · Tiếp tục thực hiện nhiệm vụ{' '}
              <b>{data.data.cards.overdue}</b> · Đang bổ nhiệm lại{' '}
              <b>{data.data.cards.inProgress}</b> · Đang bổ nhiệm mới{' '}
              <b>{data.data.cards.newInProgress ?? 0}</b>
            </div>
            <div style={{ marginTop: 8 }}>
              Bước hoàn thành trong {RECENT_STEP_DAYS} ngày qua: <b>{recentSteps.length}</b>
            </div>
            {recentSteps.slice(0, 5).map((s) => (
              <div key={`${s.doneAt}${s.fullName}${s.step}`} className="muted">
                {dateTime(s.doneAt)}: {s.fullName}, {s.step} ({s.doneBy})
              </div>
            ))}
            {recentSteps.length > 5 && (
              <div className="muted">… và {recentSteps.length - 5} bước khác</div>
            )}
            <div style={{ marginTop: 8 }}>
              Bảng {data.data.alerts.length} hồ sơ cần cảnh báo trong thư; Excel chi tiết đính kèm.
              Không kèm file minh chứng hay dữ liệu quy hoạch.
            </div>
            {data.data.alerts.slice(0, 5).map((a) => (
              <div key={a.appointmentId} className="muted">
                {a.fullName}, {a.positionName}: hết {formatVietnameseDate(a.endDate)}
              </div>
            ))}
            {data.data.alerts.length > 5 && (
              <div className="muted">… và {data.data.alerts.length - 5} hồ sơ khác</div>
            )}
          </div>
          <div>
            <Typography.Text strong>Ghi chú thêm (không bắt buộc)</Typography.Text>
            <Input.TextArea
              rows={3}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Nội dung kèm theo, hiện ở đầu thư"
            />
          </div>
        </Flex>
      )}
    </Modal>
  );
}

function HistoryModal({ onClose }: { onClose: () => void }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['email-history'],
    queryFn: () => api.get<EmailLogItem[]>('/email-reports'),
    // Thư đang chờ hoặc đang gửi thì tự cập nhật.
    refetchInterval: (q) =>
      q.state.data?.some((l) => l.status === 'QUEUED' || l.status === 'SENDING') ? 5000 : false,
  });
  return (
    <Modal
      keyboard={false}
      open
      width={1000}
      title="Lịch sử gửi email báo cáo"
      onCancel={onClose}
      footer={null}
      destroyOnHidden
    >
      {error && <Alert type="error" showIcon title={error.message} />}
      <DataTable<EmailLogItem>
        size="small"
        rowKey="id"
        loading={isLoading}
        dataSource={data}
        pagination={{ pageSize: 10 }}
        locale={{ emptyText: 'Chưa gửi email nào' }}
        columns={[
          { title: 'Thời điểm', dataIndex: 'createdAt', render: dateTime },
          {
            title: 'Người gửi',
            render: (_, l) => (l.auto ? <Tag>Tự động</Tag> : l.senderName),
          },
          {
            title: 'Người nhận',
            render: (_, l) => l.recipients.map((r) => <div key={r.id}>{r.fullName}</div>),
          },
          {
            title: 'Tiêu đề',
            dataIndex: 'subject',
            render: (v: string, l) => (
              <>
                {v}
                {l.note && <div className="muted">Ghi chú: {l.note}</div>}
              </>
            ),
          },
          { title: 'Số hồ sơ', dataIndex: 'alertCount', width: 90 },
          {
            title: 'Kết quả',
            render: (_, l) => (
              <>
                <Tag color={STATUS_COLOR[l.status]}>{EMAIL_STATUS_LABELS[l.status]}</Tag>
                {l.sentAt && <div className="muted">{dateTime(l.sentAt)}</div>}
                {l.error && <div style={{ color: '#d4291c' }}>{l.error}</div>}
              </>
            ),
          },
        ]}
      />
    </Modal>
  );
}

/** Hai nút ở đầu Dashboard: gửi email báo cáo (cần quyền gửi) và lịch sử gửi (cần quyền xem lịch sử). */
export function EmailReportButtons() {
  const can = useCan();
  const [open, setOpen] = useState<'send' | 'history' | null>(null);
  return (
    <>
      {can('email_report:history') && (
        <Button onClick={() => setOpen('history')}>Lịch sử gửi email</Button>
      )}
      {can('email_report:send') && (
        <Button onClick={() => setOpen('send')}>Gửi email báo cáo</Button>
      )}
      {open === 'send' && <SendModal onClose={() => setOpen(null)} />}
      {open === 'history' && <HistoryModal onClose={() => setOpen(null)} />}
    </>
  );
}
