/** Lỗi nghiệp vụ trả về cho người dùng; message viết bằng tiếng Việt. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
