import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type StorageFolder = 'attachments' | 'templates' | 'generated';

/** Ghi file với tên do máy chủ sinh; trả về đường dẫn tương đối trong volume. */
export async function saveFile(
  storageDir: string,
  folder: StorageFolder,
  extension: string,
  content: Buffer,
): Promise<string> {
  const now = new Date();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const path = `${folder}/${now.getUTCFullYear()}/${month}/${randomUUID()}.${extension}`;
  const absolute = join(storageDir, path);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content, { flag: 'wx' });
  return path;
}

export const loadFile = (storageDir: string, path: string) => readFile(join(storageDir, path));
