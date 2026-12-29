import { Table, Typography, type TableProps } from 'antd';

/**
 * Bảng danh sách của ứng dụng: Table của antd kèm cột STT ở đầu.
 * Số thứ tự chạy liên tục qua các trang, kể cả khi máy chủ phân trang.
 */
export function DataTable<T extends object>({
  columns = [],
  emptyLine,
  ...props
}: TableProps<T> & {
  /** Bảng phụ trong thẻ: chưa có dữ liệu thì chỉ hiện dòng chữ này thay cho khung bảng trống. */
  emptyLine?: string;
}) {
  const { pagination, dataSource } = props;
  if (emptyLine && dataSource?.length === 0 && !props.loading) {
    return <Typography.Text type="secondary">{emptyLine}</Typography.Text>;
  }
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
