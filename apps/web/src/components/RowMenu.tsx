import { App, Button, Dropdown } from 'antd';

export interface RowAction {
  key: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Câu hỏi xác nhận trước khi thực hiện. */
  confirm?: string;
}

/** Nút "⋯" gom các thao tác phụ của một dòng để cột thao tác không chiếm hết bề rộng bảng. */
export function RowMenu({ actions, subject }: { actions: RowAction[]; subject: string }) {
  const { modal } = App.useApp();
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: actions.map(({ key, label, disabled, danger }) => ({
          key,
          label,
          disabled,
          danger,
        })),
        onClick: ({ key }) => {
          const action = actions.find((a) => a.key === key)!;
          if (!action.confirm) return action.onClick();
          modal.confirm({
            title: action.confirm,
            okText: action.label,
            okButtonProps: { danger: action.danger },
            cancelText: 'Hủy',
            onOk: action.onClick,
          });
        },
      }}
    >
      <Button type="text" size="small" aria-label={`Thao tác khác: ${subject}`}>
        ⋯
      </Button>
    </Dropdown>
  );
}
