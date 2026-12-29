import { formatVietnameseDate, type ReappointmentDetail } from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import { Alert, Flex, Spin, Tabs, Tag, Typography } from 'antd';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { PersonProfile } from '../persons/PersonDetailPage';
import { ProcessTab } from './ProcessTab';

export function ReappointmentDetailPage() {
  const { id } = useParams();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const from = (location.state as { from?: string } | null)?.from ?? '';
  const isNewPage = location.pathname.startsWith('/bo-nhiem-moi');
  const { data, error } = useQuery({
    queryKey: ['reappointment', id],
    queryFn: () => api.get<ReappointmentDetail>(`/reappointments/appointments/${id}`),
    retry: false,
  });

  if (error) return <Alert type="error" showIcon title={error.message} />;
  if (!data) return <Spin />;

  return (
    <Flex vertical gap={12}>
      {isNewPage ? (
        <Link to="/bo-nhiem-moi">← Quản lý quy trình bổ nhiệm mới</Link>
      ) : (
        <Link to={`/bo-nhiem-lai${from}`}>← Quản lý quy trình bổ nhiệm lại</Link>
      )}
      <Typography.Title level={3} style={{ margin: 0 }}>
        {data.fullName}
      </Typography.Title>
      {data.caseType === 'NEW' ? (
        <Typography.Text>
          Đề nghị bổ nhiệm: {data.positionName} – {data.unitName}
        </Typography.Text>
      ) : (
        <Typography.Text>
          {data.positionName} – {data.unitName}. Hết nhiệm kỳ {formatVietnameseDate(data.endDate)}{' '}
          {data.ended ? (
            <Tag>Đã kết thúc</Tag>
          ) : data.daysLeft < 0 ? (
            <Tag color="red">đã hết {-data.daysLeft} ngày</Tag>
          ) : (
            <Tag>còn {data.daysLeft} ngày</Tag>
          )}
        </Typography.Text>
      )}
      <Tabs
        activeKey={params.get('tab') ?? 'quy-trinh'}
        // Giữ state để quay lại danh sách vẫn đúng bộ lọc.
        onChange={(tab) => setParams({ tab }, { replace: true, state: location.state })}
        items={[
          {
            key: 'thong-tin',
            label: 'Thông tin cá nhân',
            children: <PersonProfile id={String(data.personId)} />,
          },
          {
            key: 'quy-trinh',
            label: 'Quy trình xử lý bổ nhiệm',
            children: <ProcessTab detail={data} />,
          },
        ]}
      />
    </Flex>
  );
}
