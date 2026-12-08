import type { UnitDto } from '@qlns/shared';
import {
  AutoComplete,
  type AutoCompleteProps,
  DatePicker,
  Select,
  TreeSelect,
  type SelectProps,
  type TreeSelectProps,
} from 'antd';
import dayjs from 'dayjs';
import { useQualifications, useUnits } from '../api/hooks';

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

/** Mục đang dùng trong danh mục, kèm giá trị hiện tại nếu mục đó đã ngừng dùng. */
/** Chọn trong danh mục hoặc tự gõ; dùng khi tạo văn bản, không đổi hồ sơ. */
export function QualificationInput(props: AutoCompleteProps<string>) {
  const { data = [] } = useQualifications();
  return (
    <AutoComplete
      allowClear
      placeholder="Chọn hoặc tự nhập trình độ"
      // Luôn hiện cả danh mục, kể cả khi ô đã có sẵn chữ.
      showSearch={{ filterOption: false }}
      // Chọn thì điền tên đầy đủ, đúng chữ sẽ in ra.
      options={data
        .filter((q) => q.active)
        .map((q) => ({
          value: q.fullName ?? q.name,
          label: q.fullName ? `${q.fullName} (${q.name})` : q.name,
        }))}
      {...props}
    />
  );
}

export function QualificationSelect(props: SelectProps<string>) {
  const { data = [], isLoading } = useQualifications();
  return (
    <Select
      allowClear
      loading={isLoading}
      placeholder="Chọn trình độ"
      options={data
        .filter((q) => q.active || q.name === props.value)
        .map((q) => ({ value: q.name, label: q.name }))}
      {...props}
    />
  );
}
