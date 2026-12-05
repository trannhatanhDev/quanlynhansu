import { useQuery } from '@tanstack/react-query';
import { Alert, Spin, Typography } from 'antd';
import { fetchHealth } from '../api/health';

export function DashboardPage() {
  const { data, isPending, isError } = useQuery({ queryKey: ['health'], queryFn: fetchHealth });

  return (
    <>
      <Typography.Title level={3}>Dashboard</Typography.Title>
      {isPending && <Spin />}
      {isError && <Alert type="error" showIcon title="Không kết nối được máy chủ." />}
      {data && (
        <Alert
          type={data.status === 'ok' ? 'success' : 'warning'}
          showIcon
          title={
            data.status === 'ok'
              ? 'Hệ thống hoạt động bình thường.'
              : 'Máy chủ chạy nhưng chưa kết nối được cơ sở dữ liệu.'
          }
        />
      )}
    </>
  );
}
