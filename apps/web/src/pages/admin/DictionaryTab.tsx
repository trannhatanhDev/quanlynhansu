import { FIELD_DICTIONARY, FIELD_NOTES, FIELD_TYPE_LABELS, type KnownField } from '@qlns/shared';
import { Alert, Flex, Table, Tag, Typography } from 'antd';

const rows = (Object.keys(FIELD_DICTIONARY) as KnownField[]).map((name) => ({
  name,
  ...FIELD_DICTIONARY[name],
  ...FIELD_NOTES[name],
}));
const groups = [...new Set(rows.map((r) => r.group))];

export function DictionaryTab() {
  return (
    <Flex vertical gap={12}>
      <Alert
        type="info"
        showIcon
        title="Cách dùng trong file mẫu"
        description={
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            <li>
              Word và Excel: viết trường dạng <Typography.Text code>{'{ho_ten}'}</Typography.Text>;
              trong Excel đặt vào ô.
            </li>
            <li>
              Trường ngoài bảng này (ví dụ{' '}
              <Typography.Text code>{'{noi_dung_them}'}</Typography.Text>) được phép: khi import mẫu
              bạn khai báo nhãn, kiểu; người tạo văn bản nhập tay.
            </li>
            <li>
              Ngày in theo quy ước văn bản hành chính: ngày luôn 2 chữ số, tháng 01 và 02 giữ số 0,
              từ tháng 3 bỏ số 0 (05/01/2026, 09/3/2026, 10/12/2026). Riêng{' '}
              <Typography.Text code>{'{ngay_thang_ky}'}</Typography.Text> in dạng "ngày 05 tháng 3
              năm 2026".
            </li>
            <li>
              Trường "Văn bản đến", "Văn bản đi" chỉ tự điền khi tạo văn bản từ một bước của quy
              trình; tạo từ hồ sơ cá nhân thì nhập tay.
            </li>
            <li>
              Bảng lặp: <Typography.Text code>{'{#danh_sach}...{/danh_sach}'}</Typography.Text>, dữ
              liệu điền ở giai đoạn P4.
            </li>
          </ul>
        }
      />
      <Table
        size="small"
        rowKey="name"
        dataSource={rows}
        pagination={false}
        scroll={{ x: true }}
        columns={[
          {
            title: 'Trường',
            dataIndex: 'name',
            render: (name: string) => (
              <Typography.Text code copyable={{ text: `{${name}}` }}>{`{${name}}`}</Typography.Text>
            ),
          },
          { title: 'Nội dung', dataIndex: 'label' },
          {
            title: 'Nhóm',
            dataIndex: 'group',
            filters: groups.map((g) => ({ text: g, value: g })),
            onFilter: (value, row) => row.group === value,
          },
          {
            title: 'Kiểu',
            dataIndex: 'type',
            render: (t: keyof typeof FIELD_TYPE_LABELS) => FIELD_TYPE_LABELS[t],
          },
          {
            title: 'Bắt buộc',
            dataIndex: 'required',
            render: (required: boolean) =>
              required ? <Tag color="red">Có</Tag> : <Tag>Không</Tag>,
          },
          { title: 'Lấy từ', dataIndex: 'source' },
          { title: 'Ví dụ', dataIndex: 'example' },
        ]}
      />
    </Flex>
  );
}
