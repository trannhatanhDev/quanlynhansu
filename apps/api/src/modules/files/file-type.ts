import PizZip from 'pizzip';
import { AppError } from '../../lib/app-error.js';

const MIME = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} as const;

const startsWith = (buffer: Buffer, bytes: number[]) =>
  bytes.every((byte, index) => buffer[index] === byte);

function isMacroFreeDocx(buffer: Buffer): boolean {
  try {
    const names = Object.keys(new PizZip(buffer).files);
    return (
      names.includes('[Content_Types].xml') &&
      names.includes('word/document.xml') &&
      !names.some((name) => name.toLowerCase().includes('vbaproject'))
    );
  } catch {
    return false;
  }
}

/** Kiểm tra nội dung thật của file, không tin phần mở rộng hay MIME do trình duyệt gửi. */
export function detectFileType(originalName: string, buffer: Buffer) {
  const extension = originalName.split('.').pop()?.toLowerCase();
  const kind = extension === 'jpeg' ? 'jpg' : extension;
  const valid =
    (kind === 'pdf' && startsWith(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d])) ||
    (kind === 'png' && startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
    (kind === 'jpg' && startsWith(buffer, [0xff, 0xd8, 0xff])) ||
    (kind === 'docx' && isMacroFreeDocx(buffer));
  if (!valid) {
    throw new AppError(
      400,
      'INVALID_FILE',
      `File "${originalName}" không hợp lệ. Chỉ nhận PDF, DOCX (không macro), JPG, PNG đúng định dạng.`,
    );
  }
  const type = kind as keyof typeof MIME;
  return { extension: type, mime: MIME[type] };
}
