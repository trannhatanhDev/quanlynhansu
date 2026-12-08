import {
  MAX_UPLOAD_BYTES,
  PLANNING_STATUS_LABELS,
  UPLOAD_EXTENSIONS,
  type FileDto,
  type PlanningDto,
  type PlanningImportResult,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Flex,
  Form,
  Modal,
  Popconfirm,
  Select,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { useState } from 'react';
import { api } from '../api/client';
import { useCan, useSave } from '../api/hooks';
import { PersonSelect } from '../pages/reappointment/MeetingsCard';
import { PlanningFields } from './person-forms';
import { DataTable } from './DataTable';

const INVALIDATE = ['plannings'];

/** Thêm hoặc sửa quy hoạch. Không truyền personId thì cho chọn người từ hồ sơ cá nhân. */
export function PlanningModal({
  personId,
  planning,
  onClose,
}: {
  personId?: number;
  /** null: thêm mới. */
  planning: PlanningDto | null;
  onClose: () => void;
}) {
  const [form] = Form.useForm();
  const save = useSave(
    (values: { person?: { value: number } } & Record<string, unknown>) => {
      const { person, ...rest } = values;
      return planning
        ? api.put(`/plannings/${planning.id}`, rest)
        : api.post('/plannings', { personId: personId ?? person?.value, ...rest });
    },
    { success: 'Đã lưu quy hoạch.', invalidate: INVALIDATE, onDone: onClose },
  );
  return (
    <Modal
      keyboard={false}
      title={planning ? 'Sửa quy hoạch' : 'Thêm quy hoạch'}
      open
      width={800}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={save.isPending}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={planning ?? undefined}
        onFinish={(values) => save.mutate(values)}
      >
        {!personId && !planning && (
          <Form.Item
            name="person"
            label="Người được quy hoạch"
            rules={[{ required: true, message: 'Bắt buộc chọn' }]}
          >
            <PersonSelect />
          </Form.Item>
        )}
        <PlanningFields />
        {planning && (
          <Form.Item name="status" label="Trạng thái" rules={[{ required: true }]}>
            <Select
              options={Object.entries(PLANNING_STATUS_LABELS).map(([value, label]) => ({
                value,
                label,
              }))}
            />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}

/** File minh chứng (quyết định phê duyệt) của một bản ghi quy hoạch. */
export function PlanningFilesModal({
  planningId,
  title,
  editable,
  onClose,
}: {
  planningId: number;
  title: string;
  editable: boolean;
  onClose: () => void;
}) {
  const can = useCan();
  const files = useQuery({
    queryKey: ['planning-files', planningId],
    queryFn: () => api.get<FileDto[]>(`/plannings/${planningId}/files`),
  });
  const refresh = ['planning-files', 'plannings'];
  const upload = useSave(
    (file: File) => {
      const body = new FormData();
      body.append('files', file);
      return api.post(`/plannings/${planningId}/files`, body);
    },
    { success: 'Đã tải lên.', invalidate: refresh },
  );
  const remove = useSave((id: number) => api.delete(`/files/${id}`), {
    success: 'Đã xoá file.',
    invalidate: refresh,
  });
  return (
    <Modal
      keyboard={false}
      title={`Minh chứng quy hoạch: ${title}`}
      open
      onCancel={onClose}
      footer={null}
      width={720}
    >
      {editable && (
        <Flex gap={8} align="center" wrap style={{ marginBottom: 12 }}>
          <Upload
            showUploadList={false}
            accept={UPLOAD_EXTENSIONS.map((e) => `.${e}`).join(',')}
            beforeUpload={(file) => {
              upload.mutate(file);
              return false;
            }}
          >
            <Button type="primary" loading={upload.isPending}>
              Tải file lên
            </Button>
          </Upload>
          <Typography.Text type="secondary">
            PDF, DOCX, JPG, PNG; mỗi file tối đa {MAX_UPLOAD_BYTES / 1024 / 1024} MB.
          </Typography.Text>
        </Flex>
      )}
      <DataTable<FileDto>
        size="small"
        rowKey="id"
        loading={files.isLoading}
        dataSource={files.data}
        pagination={false}
        locale={{ emptyText: 'Chưa có file minh chứng' }}
        columns={[
          { title: 'Tên file', dataIndex: 'originalName' },
          { title: 'Người tải lên', dataIndex: 'uploadedBy' },
          {
            title: 'Thời điểm',
            dataIndex: 'createdAt',
            render: (v: string) => new Date(v).toLocaleString('vi-VN'),
          },
          {
            title: '',
            render: (_, f) => (
              <Flex gap={4}>
                {can('file:export') && (
                  <Button
                    type="link"
                    size="small"
                    onClick={() => api.download(`/files/${f.id}`, f.originalName)}
                  >
                    Tải về
                  </Button>
                )}
                {editable && (
                  <Popconfirm title="Xoá file này?" onConfirm={() => remove.mutate(f.id)}>
                    <Button type="link" size="small" danger>
                      Xoá
                    </Button>
                  </Popconfirm>
                )}
              </Flex>
            ),
          },
        ]}
      />
    </Modal>
  );
}

/** Nhập quy hoạch từ Excel: xem trước báo lỗi từng dòng rồi mới nhập thật. */
export function PlanningImportModal({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<PlanningImportResult | null>(null);
  const run = useSave(
    ({ source, commit }: { source: File; commit: boolean }) => {
      const body = new FormData();
      body.append('files', source);
      return api.post<PlanningImportResult>(`/plannings/import?commit=${commit}`, body);
    },
    { invalidate: INVALIDATE, onDone: setResult },
  );
  const template = useSave(() =>
    api.download('/plannings/import-template', 'mau-nhap-quy-hoach.xlsx'),
  );

  return (
    <Modal
      keyboard={false}
      title="Nhập quy hoạch từ Excel"
      open
      width={900}
      onCancel={onClose}
      destroyOnHidden
      footer={[
        <Button key="close" onClick={onClose}>
          Đóng
        </Button>,
        <Button
          key="commit"
          type="primary"
          disabled={!file || !result || result.committed || result.created === 0}
          loading={run.isPending}
          onClick={() => file && run.mutate({ source: file, commit: true })}
        >
          Nhập {result?.created ?? 0} dòng hợp lệ
        </Button>,
      ]}
    >
      <Flex gap={8} wrap style={{ marginBottom: 16 }}>
        <Button onClick={() => template.mutate(undefined)}>Tải file mẫu</Button>
        <Upload
          accept=".xlsx"
          showUploadList={false}
          beforeUpload={(f) => {
            setFile(f);
            setResult(null);
            run.mutate({ source: f, commit: false });
            return false;
          }}
        >
          <Button type="primary">
            {file ? `Chọn file khác (${file.name})` : 'Chọn file Excel'}
          </Button>
        </Upload>
      </Flex>
      {result && (
        <>
          <Alert
            type={result.failed ? 'warning' : 'success'}
            showIcon
            style={{ marginBottom: 12 }}
            title={
              result.committed
                ? `Đã nhập ${result.created} dòng. ${result.failed} dòng lỗi bị bỏ qua.`
                : `Xem trước: ${result.created} dòng hợp lệ, ${result.failed} dòng lỗi (bị bỏ qua khi nhập).`
            }
          />
          <DataTable
            size="small"
            rowKey="row"
            dataSource={result.rows}
            pagination={{ pageSize: 10 }}
            columns={[
              { title: 'Dòng', dataIndex: 'row', width: 70 },
              { title: 'Số CCCD', dataIndex: 'nationalId' },
              {
                title: 'Kết quả',
                dataIndex: 'action',
                render: (a: string) =>
                  a === 'CREATE' ? (
                    <Tag color="green">Thêm quy hoạch</Tag>
                  ) : (
                    <Tag color="red">Lỗi, bỏ qua</Tag>
                  ),
              },
              { title: 'Ghi chú', dataIndex: 'messages', render: (m: string[]) => m.join('; ') },
            ]}
          />
        </>
      )}
    </Modal>
  );
}
