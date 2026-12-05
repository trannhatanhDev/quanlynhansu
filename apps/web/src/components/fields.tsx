import type { UnitDto } from '@qlns/shared';
import { DatePicker, TreeSelect, type TreeSelectProps } from 'antd';
import dayjs from 'dayjs';
import { useUnits } from '../api/hooks';

/** DatePicker nhận và trả chuỗi YYYY-MM-DD, hiển thị ngày/tháng/năm. */
export function DateField({
  value,
  onChange,
  ...rest
}: {
  /** id, status do Form.Item truyền vào để gắn nhãn và hiện lỗi. */
  id?: string;
  value?: string | null;
  onChange?: (value: string | null) => void;
}) {
  return (
    <DatePicker
      {...rest}
      style={{ width: '100%' }}
      format="DD/MM/YYYY"
      placeholder="ngày/tháng/năm"
      value={value ? dayjs(value) : null}
      onChange={(date) => onChange?.(date ? date.format('YYYY-MM-DD') : null)}
    />
  );
}

interface Node {
  value: number;
  title: string;
  children: Node[];
}

function toTree(units: UnitDto[], parentId: number | null): Node[] {
  return units
    .filter((u) => u.parentId === parentId)
    .map((u) => ({ value: u.id, title: u.name, children: toTree(units, u.id) }));
}

export function UnitSelect(props: TreeSelectProps) {
  const { data = [], isLoading } = useUnits();
  return (
    <TreeSelect
      style={{ width: '100%' }}
      allowClear
      showSearch={{ treeNodeFilterProp: 'title' }}
      treeDefaultExpandAll
      loading={isLoading}
      treeData={toTree(data, null)}
      placeholder="Chọn đơn vị"
      {...props}
    />
  );
}
