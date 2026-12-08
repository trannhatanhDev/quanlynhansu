import type { ReappointmentDetail, ReappointmentRow } from '@qlns/shared';
import { App, Button, Popconfirm } from 'antd';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';

/** Mở quy trình ngay từ danh sách; có cảnh báo hoặc không đủ điều kiện thì sang trang chi tiết. */
export function OpenCaseButton({ row, from }: { row: ReappointmentRow; from: string }) {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const base = `/reappointments/appointments/${row.appointmentId}`;
  const open = useSave(
    async () => {
      const { eligibility } = await api.get<ReappointmentDetail>(base);
      if (eligibility.blockers.length || eligibility.warnings.length) return false;
      await api.post(`${base}/open`, { note: '' });
      return true;
    },
    {
      invalidate: ['reappointment', 'reappointments'],
      onDone: (opened) => {
        if (opened) void message.success('Đã mở quy trình.');
        else void message.info('Cần xem cảnh báo trước khi mở quy trình.');
        void navigate(`/bo-nhiem-lai/${row.appointmentId}`, { state: { from } });
      },
    },
  );
  return (
    <Popconfirm
      title={`Mở quy trình bổ nhiệm lại cho ${row.fullName}?`}
      okText="Mở quy trình"
      cancelText="Hủy"
      onConfirm={() => open.mutate(undefined)}
    >
      <Button type="primary" ghost size="small" loading={open.isPending}>
        Mở quy trình
      </Button>
    </Popconfirm>
  );
}
