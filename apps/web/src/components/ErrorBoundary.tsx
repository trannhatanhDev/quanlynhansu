import { Button, Flex, Result } from 'antd';
import { Component, type ReactNode } from 'react';

/** Trang lỗi khi hiển thị thì báo tại chỗ, không làm trắng cả ứng dụng. */
export class ErrorBoundary extends Component<
  {
    children: ReactNode;
    /** Đổi giá trị (ví dụ chuyển trang) thì bỏ thông báo lỗi, hiển thị lại. */
    resetKey?: string;
  },
  { error: Error | null }
> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidUpdate(previous: { resetKey?: string }) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <Result
        status="error"
        title="Có lỗi khi hiển thị trang"
        subTitle={`Dữ liệu đã lưu không bị ảnh hưởng. Nếu tải lại vẫn lỗi, báo quản trị viên kèm nội dung: ${error.message}`}
        extra={
          <Flex gap={8} justify="center" wrap>
            <Button type="primary" onClick={() => window.location.reload()}>
              Tải lại trang
            </Button>
            <Button onClick={() => window.location.assign('/')}>Về trang đầu</Button>
          </Flex>
        }
      />
    );
  }
}
