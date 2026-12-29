import {
  FIELD_TYPES,
  FIELD_TYPE_LABELS,
  type TemplateDto,
  type TemplateField,
  type TemplateVersionDto,
  type CaseTypeCode,
  displayStepNo,
  stepsOf,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  Flex,
  Form,
  Input,
  Modal,
  Select,
  Switch,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { useState } from 'react';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';
import { DataTable } from '../../components/DataTable';
import { RowMenu } from '../../components/RowMenu';

const required = [{ required: true, message: 'Bắt buộc nhập' }];
const CASE_TYPES = [
  { value: 'REAPPOINT', label: 'Bổ nhiệm lại' },
  { value: 'NEW', label: 'Bổ nhiệm mới' },
];
const stepOptions = (type: CaseTypeCode) => [
  { value: 0, label: 'Dùng chung' },
  ...stepsOf(type).map((s) => ({
    value: s.no,
    label: `Bước ${displayStepNo(type, s.no)}: ${s.name}`,
  })),
];

function fileForm(file: File, info?: object) {
  const body = new FormData();
  if (info) body.append('info', JSON.stringify(info));
  body.append('files', file);
  return body;
}

function FilePicker({ value, onChange }: { value?: File; onChange?: (file: File) => void }) {
  return (
    <Flex gap={8} align="center">
      <Upload
        accept=".docx,.xlsx"
        showUploadList={false}
        beforeUpload={(file) => {
          onChange?.(file);
          return false;
        }}
      >
        <Button>Chọn file .docx hoặc .xlsx</Button>
      </Upload>
      {value?.name}
    </Flex>
  );
}

function InfoModal({
  template,
  onClose,
  onImported,
}: {
  template: TemplateDto | null;
  onClose: () => void;
  onImported: (template: TemplateDto) => void;
}) {
  const [form] = Form.useForm();
  const caseType: CaseTypeCode = Form.useWatch('caseType', form) ?? 'REAPPOINT';
  const save = useSave(
    ({ file, stepNo, ...values }: Record<string, unknown> & { file?: File; stepNo: number }) => {
      const info = { ...values, stepNo: stepNo || null };
      return template
        ? api.put<TemplateDto>(`/templates/${template.id}`, info)
        : api.post<TemplateDto>('/templates', fileForm(file!, info));
    },
    {
      success: 'Đã lưu mẫu.',
      invalidate: ['templates'],
      onDone: (saved) => {
        onClose();
        if (!template) onImported(saved);
      },
    },
  );
  return (
    <Modal
      keyboard={false}
      title={template ? `Sửa mẫu ${template.code}` : 'Thêm mẫu'}
      open
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={save.isPending}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={
          template
            ? { ...template, stepNo: template.stepNo ?? 0 }
            : { stepNo: 0, active: true, caseType: 'REAPPOINT' }
        }
        onFinish={(values) => save.mutate(values)}
      >
        {!template && (
          <Form.Item name="code" label="Mã mẫu" rules={required} extra="Chữ hoa, số, dấu _">
            <Input />
          </Form.Item>
        )}
        <Form.Item name="name" label="Tên mẫu" rules={required}>
          <Input />
        </Form.Item>
        <Form.Item name="docType" label="Loại văn bản" rules={required}>
          <Input />
        </Form.Item>
        <Form.Item name="caseType" label="Quy trình">
          <Select
            options={CASE_TYPES}
            // Số bước của hai quy trình khác nhau nên chọn lại.
            onChange={() => form.setFieldValue('stepNo', 0)}
          />
        </Form.Item>
        <Form.Item name="stepNo" label="Bước áp dụng">
          <Select options={stepOptions(caseType)} />
        </Form.Item>
        {template ? (
          <Form.Item name="active" label="Đang sử dụng" valuePropName="checked">
            <Switch />
          </Form.Item>
        ) : (
          <Form.Item name="file" label="File mẫu" rules={required}>
            <FilePicker />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}

function FieldsModal({ template, onClose }: { template: TemplateDto; onClose: () => void }) {
  const [fields, setFields] = useState<TemplateField[]>(template.current?.fields ?? []);
  const unknown = fields.filter((f) => !f.known);
  const save = useSave(
    () =>
      api.put(`/templates/${template.id}/fields`, {
        fields: unknown.map(({ name, label, type, required }) => ({
          name,
          label,
          type,
          required,
        })),
      }),
    { success: 'Đã lưu khai báo trường.', invalidate: ['templates'], onDone: onClose },
  );
  const change = (target: TemplateField, patch: Partial<TemplateField>) =>
    setFields((list) => list.map((f) => (f === target ? { ...f, ...patch } : f)));

  return (
    <Modal
      keyboard={false}
      title={`Trường của mẫu ${template.code}`}
      open
      width={800}
      onCancel={onClose}
      onOk={() => (unknown.length ? save.mutate(undefined) : onClose())}
      okText={unknown.length ? 'Lưu' : 'Đóng'}
      confirmLoading={save.isPending}
    >
      {unknown.length > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title={`Có ${unknown.length} trường ngoài từ điển. Kiểm tra xem có gõ sai tên không; nếu đúng, đặt nhãn và kiểu để nhập tay khi tạo văn bản.`}
        />
      )}
      <DataTable<TemplateField>
        size="small"
        rowKey={(f) => `${f.list ?? ''}.${f.name}`}
        dataSource={fields}
        pagination={false}
        scroll={{ x: true }}
        columns={[
          {
            title: 'Tên trường',
            render: (_, f) => (
              <>
                <Typography.Text code>{`{${f.name}}`}</Typography.Text>
                {!f.known && <Tag color="orange">Trường lạ</Tag>}
                {f.list && <Tag>Bảng lặp {f.list}</Tag>}
              </>
            ),
          },
          {
            title: 'Nhãn',
            render: (_, f) =>
              f.known ? (
                f.label
              ) : (
                <Input
                  aria-label={`Nhãn ${f.name}`}
                  value={f.label}
                  onChange={(e) => change(f, { label: e.target.value })}
                />
              ),
          },
          {
            title: 'Kiểu',
            width: 110,
            render: (_, f) => (
              <Select
                aria-label={`Kiểu ${f.name}`}
                disabled={f.known}
                value={f.type}
                style={{ width: 90 }}
                options={FIELD_TYPES.map((value) => ({ value, label: FIELD_TYPE_LABELS[value] }))}
                onChange={(type) => change(f, { type })}
              />
            ),
          },
          {
            title: 'Bắt buộc',
            width: 90,
            render: (_, f) => (
              <Checkbox
                aria-label={`Bắt buộc ${f.name}`}
                disabled={f.known}
                checked={f.required}
                onChange={(e) => change(f, { required: e.target.checked })}
              />
            ),
          },
        ]}
      />
    </Modal>
  );
}

function HistoryModal({ template, onClose }: { template: TemplateDto; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ['templates', template.id, 'versions'],
    queryFn: () => api.get<TemplateVersionDto[]>(`/templates/${template.id}/versions`),
  });
  const download = useSave((v: TemplateVersionDto) =>
    api.download(`/templates/${template.id}/versions/${v.id}/file`, v.fileName),
  );
  return (
    <Modal
      keyboard={false}
      title={`Lịch sử phiên bản ${template.code}`}
      open
      onCancel={onClose}
      footer={null}
    >
      <DataTable<TemplateVersionDto>
        size="small"
        rowKey="id"
        loading={isLoading}
        dataSource={data}
        pagination={false}
        columns={[
          { title: 'Phiên bản', dataIndex: 'version' },
          { title: 'File', dataIndex: 'fileName' },
          {
            title: 'Ngày import',
            dataIndex: 'createdAt',
            render: (value: string) => new Date(value).toLocaleString('vi-VN'),
          },
          {
            title: '',
            render: (_, v) => (
              <Button type="link" size="small" onClick={() => download.mutate(v)}>
                Tải về
              </Button>
            ),
          },
        ]}
      />
    </Modal>
  );
}

export function TemplatesTab() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['templates'],
    queryFn: () => api.get<TemplateDto[]>('/templates'),
  });
  const [editing, setEditing] = useState<TemplateDto | null | undefined>();
  const [fields, setFields] = useState<TemplateDto>();
  const [history, setHistory] = useState<TemplateDto>();

  // Sau khi import, mở bảng trường nếu có trường lạ để người import kiểm tra.
  const afterImport = (template: TemplateDto) => {
    if (template.current?.fields.some((f) => !f.known)) setFields(template);
  };
  const importFile = useSave(
    ({ id, file }: { id: number; file: File }) =>
      api.post<TemplateDto>(`/templates/${id}/versions`, fileForm(file)),
    { success: 'Đã import file mẫu.', invalidate: ['templates'], onDone: afterImport },
  );

  return (
    <Flex vertical gap={12} align="start">
      <Button type="primary" onClick={() => setEditing(null)}>
        Thêm mẫu
      </Button>
      {error && <Alert type="error" showIcon title={error.message} />}
      <DataTable<TemplateDto>
        style={{ width: '100%' }}
        rowKey="id"
        loading={isLoading || importFile.isPending}
        dataSource={data}
        pagination={false}
        scroll={{ x: true }}
        columns={[
          { title: 'Mã', dataIndex: 'code' },
          { title: 'Tên mẫu', dataIndex: 'name', minWidth: 220 },
          { title: 'Loại', dataIndex: 'docType', minWidth: 90 },
          {
            title: 'Quy trình',
            dataIndex: 'caseType',
            minWidth: 100,
            render: (type: CaseTypeCode) => CASE_TYPES.find((c) => c.value === type)?.label,
          },
          {
            title: 'Bước',
            dataIndex: 'stepNo',
            render: (step: number | null, t) =>
              step === null ? 'Dùng chung' : displayStepNo(t.caseType, step),
          },
          {
            title: 'File',
            render: (_, t) =>
              t.current ? (
                `${t.current.format} v${t.current.version}`
              ) : (
                <Tag color="orange">Chưa có file</Tag>
              ),
          },
          {
            title: 'Trạng thái',
            render: (_, t) =>
              t.active ? <Tag color="green">Đang dùng</Tag> : <Tag>Ngừng sử dụng</Tag>,
          },
          {
            title: '',
            render: (_, t) => (
              <Flex gap={4} align="center">
                <Upload
                  accept=".docx,.xlsx"
                  showUploadList={false}
                  beforeUpload={(file) => {
                    importFile.mutate({ id: t.id, file });
                    return false;
                  }}
                >
                  <Button type="link" size="small">
                    Import
                  </Button>
                </Upload>
                <Button type="link" size="small" onClick={() => setEditing(t)}>
                  Sửa
                </Button>
                <RowMenu
                  subject={t.code}
                  actions={[
                    {
                      key: 'fields',
                      label: 'Xem trường',
                      disabled: !t.current,
                      onClick: () => setFields(t),
                    },
                    {
                      key: 'history',
                      label: 'Tải về, lịch sử phiên bản',
                      disabled: !t.current,
                      onClick: () => setHistory(t),
                    },
                  ]}
                />
              </Flex>
            ),
          },
        ]}
      />
      {editing !== undefined && (
        <InfoModal
          template={editing}
          onClose={() => setEditing(undefined)}
          onImported={afterImport}
        />
      )}
      {fields && <FieldsModal template={fields} onClose={() => setFields(undefined)} />}
      {history && <HistoryModal template={history} onClose={() => setHistory(undefined)} />}
    </Flex>
  );
}
