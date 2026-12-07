import { Table, type TableProps } from 'antd';

/**
 * Bảng danh sách của ứng dụng: Table của antd kèm cột STT ở đầu.
 * Số thứ tự chạy liên tục qua các trang, kể cả khi máy chủ phân trang.
 */
export function DataTable<T extends object>({ columns = [], ...props }: TableProps<T>) {
  const { pagination, dataSource } = props;
  // Máy chủ phân trang khi trang truyền vào "total": dataSource chỉ là trang đang xem.
  const serverPaged = pagination && pagination.total !== undefined;
  const offset = serverPaged ? ((pagination.current ?? 1) - 1) * (pagination.pageSize ?? 10) : 0;
  // Trình duyệt tự phân trang: "index" của antd đếm lại từ đầu mỗi trang, nên dò trong cả danh sách.
  const clientPaged = pagination !== false && !serverPaged;

  return (
    <Table<T>
      {...props}
      columns={[
        {
          title: 'STT',
          key: 'stt',
          width: 60,
          align: 'center',
          render: (_, record, index) =>
            clientPaged && dataSource ? dataSource.indexOf(record) + 1 : offset + index + 1,
        },
        ...columns,
      ]}
    />
  );
}
