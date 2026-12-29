import { useState } from 'react';
import { expandQualification } from '@qlns/shared';
import type { UnitDto } from '@qlns/shared';
import {
  AutoComplete,
  DatePicker,
  Input,
  type InputProps,
  Select,
  TreeSelect,
  type SelectProps,
  type TreeSelectProps,
  Flex,
  Radio,
  Tag,
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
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

/** Danh sách ngày; nhận và trả mảng chuỗi YYYY-MM-DD xếp tăng dần. Chọn ngày nào ghi nhận ngay. */
export function DatesField({
  id,
  value = [],
  onChange,
}: {
  id?: string;
  value?: string[];
  onChange?: (value: string[]) => void;
}) {
  return (
    <Flex gap={8} wrap align="center">
      {value.map((day) => (
        <Tag key={day} closable onClose={() => onChange?.(value.filter((d) => d !== day))}>
          {dayjs(day).format('DD/MM/YYYY')}
        </Tag>
      ))}
      <DatePicker
        id={id}
        format="DD/MM/YYYY"
        placeholder="Thêm ngày"
        value={null}
        onChange={(date: Dayjs | null) => {
          const day = date?.format('YYYY-MM-DD');
          if (day && !value.includes(day)) onChange?.([...value, day].sort());
        }}
      />
    </Flex>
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
/**
 * Trình độ khi tạo văn bản: chọn cách ghi đầy đủ hoặc viết tắt, chọn trong danh mục hoặc tự gõ.
 * Chữ đang hiện trong ô là chữ in ra. Không đổi hồ sơ.
 */
export function QualificationInput({
  id,
  value,
  onChange,
}: {
  id?: string;
  value?: string;
  onChange?: (value: string) => void;
}) {
  const { data = [] } = useQualifications();
  const [chosen, setChosen] = useState<'full' | 'short'>('full');
  const items = data.map((q) => ({
    active: q.active,
    short: q.name,
    full: expandQualification(q.name, data),
  }));
  const current = items.find((q) => q.short === value || q.full === value);
  // Giá trị thuộc danh mục thì cách ghi suy ra từ chính nó; chữ tự gõ giữ lựa chọn gần nhất.
  const mode =
    current && current.short !== current.full
      ? value === current.full
        ? 'full'
        : 'short'
      : chosen;

  return (
    <Flex vertical gap={8}>
      <Radio.Group
        aria-label="Cách ghi trình độ"
        value={mode}
        onChange={(e) => {
          const next = e.target.value as 'full' | 'short';
          setChosen(next);
          if (current) onChange?.(current[next]);
        }}
        options={[
          { value: 'full', label: 'Đầy đủ' },
          { value: 'short', label: 'Viết tắt' },
        ]}
      />
      <AutoComplete
        id={id}
        value={value}
        onChange={(next: string) => onChange?.(next ?? '')}
        allowClear
        placeholder="Chọn hoặc tự nhập trình độ"
        // Luôn hiện cả danh mục, kể cả khi ô đã có sẵn chữ.
        showSearch={{ filterOption: false }}
        options={items.filter((q) => q.active).map((q) => ({ value: q[mode], label: q[mode] }))}
      />
    </Flex>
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

/** Viết hoa chữ cái đầu mỗi từ; các chữ còn lại giữ nguyên như người dùng gõ. */
const capitalizeWords = (text: string) =>
  text.replace(/(^|\s)(\p{Ll})/gu, (_, space: string, letter: string) => {
    return space + letter.toLocaleUpperCase('vi');
  });

/**
 * Ô họ và tên: hiện viết hoa ngay khi gõ (chỉ bằng CSS) và sửa giá trị khi rời ô.
 * Không sửa giá trị giữa lúc gõ để bộ gõ tiếng Việt không bị lặp hoặc mất chữ.
 */
export function NameInput({ onChange, onBlur, ...rest }: InputProps) {
  return (
    <Input
      {...rest}
      style={{ textTransform: 'capitalize' }}
      onChange={onChange}
      onBlur={(event) => {
        const next = capitalizeWords(event.target.value);
        if (next !== event.target.value) {
          event.target.value = next;
          onChange?.(event);
        }
        onBlur?.(event);
      }}
    />
  );
}
