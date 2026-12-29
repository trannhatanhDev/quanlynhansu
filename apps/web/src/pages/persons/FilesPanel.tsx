import { MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES, UPLOAD_EXTENSIONS, type FileDto } from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import { Button, Flex, Popconfirm, Typography, Upload } from 'antd';
import { useState } from 'react';
import { api } from '../../api/client';
import { useCan, useSave } from '../../api/hooks';
import { DataTable } from '../../components/DataTable';
import { FileViewer, canView } from '../../components/FileViewer';

export function FilesPanel({ personId, editable }: { personId: number; editable: boolean }) {
  const can = useCan();
  const [selected, setSelected] = useState<File[]>([]);
  const [viewing, setViewing] = useState<FileDto>();
  const { data, isLoading } = useQuery({
    queryKey: ['files', personId],
    queryFn: () => api.get<FileDto[]>(`/persons/${personId}/files`),
  });

  const upload = useSave(
    (files: File[]) => {
      const body = new FormData();
      for (const file of files) body.append('files', file);
      return api.post(`/persons/${personId}/files`, body);
    },
    { success: 'Đã tải lên.', invalidate: ['files'], onDone: () => setSelected([]) },
  );
  const remove = useSave((id: number) => api.delete(`/files/${id}`), {
    success: 'Đã xoá file.',
    invalidate: ['files'],
  });
  const download = useSave((file: FileDto) => api.download(`/files/${file.id}`, file.originalName));

  return (
    <>
      {editable && (
        <Flex vertical gap={8} align="start" style={{ marginBottom: 16 }}>
          <Upload
            multiple
            accept={UPLOAD_EXTENSIONS.map((e) => `.${e}`).join(',')}
            maxCount={MAX_UPLOAD_FILES}
            beforeUpload={(file) => {
              setSelected((list) => [...list, file]);
              return false;
            }}
            onRemove={(removed) =>
              setSelected((list) => list.filter((f) => f !== (removed as unknown)))
            }
            fileList={selected as unknown as { uid: string; name: string }[]}
          >
            <Button>Chọn file</Button>
          </Upload>
          <Typography.Text type="secondary">
            PDF, DOCX, JPG, PNG; mỗi file tối đa {MAX_UPLOAD_BYTES / 1024 / 1024} MB.
          </Typography.Text>
          {selected.length > 0 && (
            <Button
              type="primary"
              loading={upload.isPending}
              onClick={() => upload.mutate(selected)}
            >
              Tải lên {selected.length} file
            </Button>
          )}
        </Flex>
      )}
      <DataTable<FileDto>
        rowKey="id"
        size="small"
        loading={isLoading}
        emptyLine="Chưa có file"
        dataSource={data}
        scroll={{ x: true }}
        pagination={false}
        columns={[
          { title: 'Tên file', dataIndex: 'originalName', minWidth: 220 },
          {
            title: 'Dung lượng',
            dataIndex: 'size',
            render: (size: number) => `${Math.ceil(size / 1024).toLocaleString('vi-VN')} KB`,
          },
          { title: 'Người tải lên', dataIndex: 'uploadedBy' },
          {
            title: 'Thời điểm',
            dataIndex: 'createdAt',
            render: (value: string) => new Date(value).toLocaleString('vi-VN'),
          },
          {
            title: '',
            render: (_, file) => (
              <Flex gap={8}>
                {can('file:export') && canView(file.originalName) && (
                  <Button type="link" size="small" onClick={() => setViewing(file)}>
                    Xem
                  </Button>
                )}
                {can('file:export') && (
                  <Button type="link" size="small" onClick={() => download.mutate(file)}>
                    Tải về
                  </Button>
                )}
                {editable && (
                  <Popconfirm title="Xoá file này?" onConfirm={() => remove.mutate(file.id)}>
                    <Button type="link" size="small" danger>
                      Xoá
                    </Button>
                  </Popconfirm>
                )}
              </Flex>
            ),
          },
        ]}
      />
      {viewing && (
        <FileViewer
          url={`/files/${viewing.id}`}
          name={viewing.originalName}
          onClose={() => setViewing(undefined)}
        />
      )}
    </>
  );
}
