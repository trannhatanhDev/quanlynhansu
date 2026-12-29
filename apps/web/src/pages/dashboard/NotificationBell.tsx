import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Empty, Flex, List, Popover, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';
import { Icon } from '../../layout/icons';

interface NotificationData {
  unread: number;
  items: {
    id: number;
    title: string;
    content: string | null;
    link: string | null;
    read: boolean;
    createdAt: string;
  }[];
}

/** Chuông thông báo cảnh báo hết nhiệm kỳ ở thanh trên. */
export function NotificationBell() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<NotificationData>('/notifications'),
    refetchInterval: 60_000,
  });
  const read = useSave((id: number) => api.post(`/notifications/${id}/read`), {
    invalidate: ['notifications'],
  });
  const readAll = useSave(() => api.post('/notifications/read-all'), {
    invalidate: ['notifications'],
  });

  const content = (
    <Flex vertical gap={8} style={{ width: 'min(380px, calc(100vw - 56px))' }}>
      <Flex justify="space-between" align="center">
        <Typography.Text strong>Thông báo</Typography.Text>
        <Button size="small" type="link" onClick={() => readAll.mutate(undefined)}>
          Đánh dấu đã đọc tất cả
        </Button>
      </Flex>
      {data && data.items.length > 0 ? (
        <List
          size="small"
          style={{ maxHeight: 360, overflow: 'auto' }}
          dataSource={data.items}
          renderItem={(n) => (
            <List.Item
              style={{ cursor: n.link ? 'pointer' : undefined, opacity: n.read ? 0.6 : 1 }}
              onClick={() => {
                if (!n.read) read.mutate(n.id);
                if (n.link) {
                  setOpen(false);
                  void navigate(n.link);
                }
              }}
            >
              <List.Item.Meta title={n.read ? n.title : <b>{n.title}</b>} description={n.content} />
            </List.Item>
          )}
        />
      ) : (
        <Empty description="Chưa có thông báo" />
      )}
    </Flex>
  );

  return (
    <Popover
      content={content}
      trigger="click"
      placement="bottomRight"
      open={open}
      onOpenChange={setOpen}
    >
      <Badge count={data?.unread ?? 0} size="small">
        <Button size="large" type="text" aria-label="Thông báo" icon={<Icon name="bell" />} />
      </Badge>
    </Popover>
  );
}
