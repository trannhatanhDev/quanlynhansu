import {
  FIELD_DICTIONARY,
  FIELD_NOTES,
  FIELD_TYPE_LABELS,
  LIST_DICTIONARY,
  type KnownField,
  type KnownList,
} from '@qlns/shared';
import { Alert, Flex, Tag, Typography } from 'antd';
import { DataTable } from '../../components/DataTable';

const rows = (Object.keys(FIELD_DICTIONARY) as KnownField[]).map((name) => ({
  name,
  ...FIELD_DICTIONARY[name],
  ...FIELD_NOTES[name],
}));
const lists = (Object.keys(LIST_DICTIONARY) as KnownList[]).flatMap((list) =>
  Object.entries(LIST_DICTIONARY[list].fields).map(([name, field]) => ({
    key: `${list}.${name}`,
    list,
    listLabel: LIST_DICTIONARY[list].label,
    name,
    ...field,
  })),
);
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
              Bảng lặp (bước 5): đặt <Typography.Text code>{'{#hoi_nghi}'}</Typography.Text> ở ô đầu
              và <Typography.Text code>{'{/hoi_nghi}'}</Typography.Text> ở ô cuối của dòng mẫu, các
              cột giữa dùng trường trong bảng "Bảng lặp" bên dưới. Trong Word, dòng của bảng lặp
              theo số hội nghị hoặc số người; trong Excel, công thức tổng tự bao đủ các dòng thêm.
              Chỉ nhận các bảng lặp có sẵn.
            </li>
            <li>
              Trường "Hội nghị (bước 5)" và bảng <Typography.Text code>thanh_phan</Typography.Text>,{' '}
              <Typography.Text code>ban_kiem_phieu</Typography.Text> thuộc một hội nghị cụ thể: khi
              tạo văn bản, người dùng chọn hội nghị. Bảng{' '}
              <Typography.Text code>hoi_nghi</Typography.Text> và{' '}
              <Typography.Text code>{'{so_hoi_nghi}'}</Typography.Text> dùng cho bảng tổng hợp cả hồ
              sơ.
            </li>
          </ul>
        }
      />
      <DataTable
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
      <Typography.Title level={5} style={{ margin: 0 }}>
        Bảng lặp (hệ thống điền, người dùng không nhập)
      </Typography.Title>
      <DataTable
        size="small"
        rowKey="key"
        dataSource={lists}
        pagination={false}
        scroll={{ x: true }}
        columns={[
          {
            title: 'Bảng lặp',
            dataIndex: 'list',
            render: (list: string, row) => (
              <>
                <Typography.Text code>{`{#${list}}…{/${list}}`}</Typography.Text> {row.listLabel}
              </>
            ),
          },
          {
            title: 'Cột',
            dataIndex: 'name',
            render: (name: string) => (
              <Typography.Text code copyable={{ text: `{${name}}` }}>{`{${name}}`}</Typography.Text>
            ),
          },
          { title: 'Nội dung', dataIndex: 'label' },
          {
            title: 'Kiểu',
            dataIndex: 'type',
            render: (t: keyof typeof FIELD_TYPE_LABELS) => FIELD_TYPE_LABELS[t],
          },
        ]}
      />
    </Flex>
  );
}
