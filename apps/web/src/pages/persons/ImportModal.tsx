import type { ImportResult, ImportRowResult } from '@qlns/shared';
import { Alert, Button, Flex, Modal, Tag, Upload } from 'antd';
import { useState } from 'react';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';
import { DataTable } from '../../components/DataTable';

const ACTIONS = {
  CREATE_PERSON: <Tag color="green">Thêm hồ sơ</Tag>,
  ADD_APPOINTMENT: <Tag color="blue">Thêm lần bổ nhiệm</Tag>,
  ERROR: <Tag color="red">Lỗi, bỏ qua</Tag>,
};

export function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const run = useSave(
    ({ source, commit }: { source: File; commit: boolean }) => {
      const body = new FormData();
      body.append('files', source);
      return api.post<ImportResult>(`/persons/import?commit=${commit}`, body);
    },
    { invalidate: ['persons'], onDone: setResult },
  );
  const download = useSave(() => api.download('/persons/import-template', 'mau-nhap-ho-so.xlsx'));

  const close = () => {
    setFile(null);
    setResult(null);
    onClose();
  };
  const valid = result ? result.created + result.appointmentsAdded : 0;

  return (
    <Modal
      keyboard={false}
      title="Nhập hồ sơ từ Excel"
      open={open}
      onCancel={close}
      width={900}
      destroyOnHidden
      footer={[
        <Button key="close" onClick={close}>
          Đóng
        </Button>,
        <Button
          key="commit"
          type="primary"
          disabled={!file || !result || result.committed || valid === 0}
          loading={run.isPending}
          onClick={() => file && run.mutate({ source: file, commit: true })}
        >
          Nhập {valid} dòng hợp lệ
        </Button>,
      ]}
    >
      <Flex gap={8} wrap style={{ marginBottom: 16 }}>
        <Button onClick={() => download.mutate(undefined)}>Tải file mẫu</Button>
        <Upload
          accept=".xlsx"
          showUploadList={false}
          beforeUpload={(source) => {
            setFile(source);
            setResult(null);
            run.mutate({ source, commit: false });
            return false;
          }}
        >
          <Button type="primary" ghost loading={run.isPending}>
            Chọn file để xem trước
          </Button>
        </Upload>
        {file && <span style={{ alignSelf: 'center' }}>{file.name}</span>}
      </Flex>
      {result && (
        <>
          <Alert
            showIcon
            type={result.committed ? 'success' : 'info'}
            title={`${result.committed ? 'Đã nhập' : 'Xem trước, chưa ghi dữ liệu'}: ${result.created} hồ sơ mới, ${result.appointmentsAdded} lần bổ nhiệm thêm, ${result.failed} dòng lỗi.`}
            style={{ marginBottom: 12 }}
          />
          {result.overdueUnmarked > 0 && (
            <Alert
              showIcon
              type="warning"
              title={`${result.overdueUnmarked} dòng đã quá ngày hết nhiệm kỳ nhưng bỏ trống "Trạng thái bổ nhiệm" nên được tính là đang giữ chức vụ. Chức vụ đã thôi giữ thì ghi "Đã kết thúc" rồi chọn lại file.`}
              style={{ marginBottom: 12 }}
            />
          )}
          <DataTable<ImportRowResult>
            size="small"
            rowKey="row"
            dataSource={result.rows}
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            scroll={{ x: true }}
            columns={[
              { title: 'Dòng', dataIndex: 'row', width: 70 },
              { title: 'Số CCCD', dataIndex: 'nationalId' },
              { title: 'Họ và tên', dataIndex: 'fullName' },
              {
                title: 'Kết quả',
                dataIndex: 'action',
                render: (a: keyof typeof ACTIONS) => ACTIONS[a],
              },
              { title: 'Ghi chú', dataIndex: 'messages', render: (m: string[]) => m.join('; ') },
            ]}
          />
        </>
      )}
    </Modal>
  );
}
