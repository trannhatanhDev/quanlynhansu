import { Empty, Typography } from 'antd';

export function PlaceholderPage({
  title,
  note = 'Đang phát triển',
}: {
  title: string;
  note?: string;
}) {
  return (
    <>
      <Typography.Title level={3}>{title}</Typography.Title>
      <Empty description={note} />
    </>
  );
}
