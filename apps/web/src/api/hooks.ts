import type { CurrentUser, PositionDto, QualificationDto, UnitDto } from '@qlns/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { api } from './client';

export const useMe = () =>
  useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<CurrentUser>('/auth/me'),
    retry: false,
    // Đổi quyền trên trang quản trị phản ánh lên menu của người dùng.
    refetchInterval: 60_000,
  });

export function useCan() {
  const { data } = useMe();
  return (code: string) => data?.permissions.includes(code) ?? false;
}

export const useUnits = () =>
  useQuery({ queryKey: ['units'], queryFn: () => api.get<UnitDto[]>('/units') });

export const usePositions = () =>
  useQuery({ queryKey: ['positions'], queryFn: () => api.get<PositionDto[]>('/positions') });

/** Gọi API ghi dữ liệu: báo thành công/lỗi và tải lại dữ liệu liên quan. */
export function useSave<TInput, TResult = void>(
  action: (input: TInput) => Promise<TResult>,
  options: {
    success?: string;
    invalidate?: string[];
    onDone?: (result: TResult) => void;
  } = {},
) {
  const { message } = App.useApp();
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: async (result) => {
      await Promise.all(
        (options.invalidate ?? []).map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
      if (options.success) void message.success(options.success);
      options.onDone?.(result);
    },
    onError: (error) => void message.error(error.message),
  });
}

export const useQualifications = () =>
  useQuery({
    queryKey: ['qualifications'],
    queryFn: () => api.get<QualificationDto[]>('/qualifications'),
  });
