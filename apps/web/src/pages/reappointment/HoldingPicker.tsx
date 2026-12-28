import { formatVietnameseDate, type HoldingDto } from '@qlns/shared';
import { Checkbox, Flex, Typography } from 'antd';

/** Bổ nhiệm mới: chọn chức vụ đang giữ sẽ kết thúc từ ngày quyết định. */
export function HoldingPicker({
  holdings,
  value,
  onChange,
}: {
  holdings: HoldingDto[];
  value: number[];
  onChange: (ids: number[]) => void;
}) {
  if (!holdings.length) {
    return <Typography.Paragraph>Người này hiện không giữ chức vụ nào.</Typography.Paragraph>;
  }
  return (
    <Flex vertical gap={6} style={{ marginBottom: 12 }}>
      <Typography.Text>
        Tick chức vụ sẽ <b>kết thúc</b> từ ngày quyết định; chức vụ không tick được giữ và chuyển
        thành kiêm nhiệm.
      </Typography.Text>
      <Checkbox.Group
        value={value}
        onChange={onChange}
        options={holdings.map((h) => ({
          value: h.appointmentId,
          label: `${h.positionName} – ${h.unitName} (đến ${formatVietnameseDate(h.endDate)})`,
        }))}
        style={{ flexDirection: 'column' }}
      />
    </Flex>
  );
}
