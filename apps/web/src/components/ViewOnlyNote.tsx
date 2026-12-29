import { Alert } from 'antd';

/** Người có quyền sửa nhưng hồ sơ ngoài phạm vi: nói rõ vì sao không thấy nút thao tác. */
export function ViewOnlyNote() {
  return (
    <Alert
      type="info"
      showIcon
      title="Bạn chỉ xem được hồ sơ này, vì đơn vị công tác chính của người này không thuộc phạm vi bạn phụ trách."
    />
  );
}
