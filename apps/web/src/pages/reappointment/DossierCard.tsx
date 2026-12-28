import {
  DOSSIER_PROBLEMS,
  DOSSIER_STATE_LABELS,
  formatVietnameseDate,
  type CaseDto,
  type DossierItemDto,
  type DossierState,
} from '@qlns/shared';
import { Button, Card, Checkbox, Flex, Form, Input, Modal, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';
import { DataTable } from '../../components/DataTable';
import { DateField } from '../../components/fields';

const STATE_COLORS: Record<DossierState, string | undefined> = {
  OK: 'green',
  EXPIRING: 'gold',
  EXPIRED: 'red',
  NO_DATE: 'orange',
  MISSING: 'orange',
  OPTIONAL: undefined,
};

function DossierModal({
  caseId,
  item,
  onClose,
}: {
  caseId: number;
  item: DossierItemDto;
  onClose: () => void;
}) {
  const [form] = Form.useForm();
  const provided = Form.useWatch('provided', form) as boolean | undefined;
  const save = useSave(
    (values: object) => api.put(`/reappointments/cases/${caseId}/dossier/${item.itemId}`, values),
    { success: 'Đã lưu thành phần hồ sơ.', invalidate: ['reappointment'], onDone: onClose },
  );
  return (
    <Modal
      keyboard={false}
      title={item.name}
      open
      onCancel={onClose}
      okText="Lưu"
      confirmLoading={save.isPending}
      onOk={() => form.submit()}
    >
      {item.description && (
        <Typography.Paragraph type="secondary">{item.description}</Typography.Paragraph>
      )}
      <Form
        form={form}
        name="dossier"
        layout="vertical"
        initialValues={{
          provided: item.provided,
          issuedDate: item.issuedDate ?? undefined,
          note: item.note ?? undefined,
        }}
        onFinish={(values) => save.mutate({ ...values, provided: values.provided === true })}
      >
        <Form.Item name="provided" valuePropName="checked">
          <Checkbox>Đã có trong hồ sơ</Checkbox>
        </Form.Item>
        <Form.Item
          name="issuedDate"
          label="Ngày lập"
          rules={[{ required: provided && item.validityMonths !== null, message: 'Bắt buộc nhập' }]}
          extra={
            item.validityMonths !== null &&
            `Còn hiệu lực ${item.validityMonths} tháng kể từ ngày lập.`
          }
        >
          <DateField />
        </Form.Item>
        <Form.Item name="note" label="Ghi chú">
          <Input.TextArea rows={2} maxLength={2000} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

/** Thành phần hồ sơ theo Điều 34 Nghị định 259/2026/NĐ-CP; chỉ nhắc, không chặn hoàn thành bước. */
export function DossierCard({ caseData, editable }: { caseData: CaseDto; editable: boolean }) {
  const [editing, setEditing] = useState<DossierItemDto>();
  const { dossier } = caseData;
  if (dossier.length === 0) return null;
  const count = (state: DossierState) => dossier.filter((d) => d.state === state).length;
  const shown = [...DOSSIER_PROBLEMS, 'EXPIRING' as const].filter((state) => count(state) > 0);
  return (
    <Card
      size="small"
      title="Thành phần hồ sơ (Điều 34)"
      extra={
        <Flex gap={4} wrap>
          {shown.length === 0 && <Tag color="green">Đủ hồ sơ</Tag>}
          {shown.map((state) => (
            <Tag key={state} color={STATE_COLORS[state]}>
              {DOSSIER_STATE_LABELS[state]}: {count(state)}
            </Tag>
          ))}
        </Flex>
      }
    >
      <DataTable<DossierItemDto>
        size="small"
        rowKey="itemId"
        dataSource={dossier}
        pagination={false}
        scroll={{ x: true }}
        columns={[
          {
            title: 'Thành phần',
            dataIndex: 'name',
            render: (name: string, row) => (
              <>
                {name}
                {row.note && (
                  <div>
                    <Typography.Text type="secondary">{row.note}</Typography.Text>
                  </div>
                )}
              </>
            ),
          },
          {
            title: 'Ngày lập',
            dataIndex: 'issuedDate',
            render: (date: string | null) => formatVietnameseDate(date),
          },
          {
            title: 'Hiệu lực đến',
            dataIndex: 'validUntil',
            render: (date: string | null) => formatVietnameseDate(date),
          },
          {
            title: 'Tình trạng',
            dataIndex: 'state',
            render: (state: DossierState) => (
              <Tag color={STATE_COLORS[state]}>{DOSSIER_STATE_LABELS[state]}</Tag>
            ),
          },
          ...(editable
            ? [
                {
                  title: '',
                  render: (_: unknown, row: DossierItemDto) => (
                    <Button type="link" size="small" onClick={() => setEditing(row)}>
                      Cập nhật
                    </Button>
                  ),
                },
              ]
            : []),
        ]}
      />
      {editing && (
        <DossierModal caseId={caseData.id} item={editing} onClose={() => setEditing(undefined)} />
      )}
    </Card>
  );
}
