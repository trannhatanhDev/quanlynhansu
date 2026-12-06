/** Chuyển file Word, Excel sang PDF/A bằng LibreOffice (chạy không giao diện). */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { AppError } from '../lib/app-error.js';

const run = promisify(execFile);

export type OfficeFormat = 'docx' | 'xlsx';
export type PdfConverter = (input: Buffer, format: OfficeFormat) => Promise<Buffer>;

/** PDF/A-2b: bản lưu trữ lâu dài, các hệ thống ký số thường chấp nhận. */
const PDF_A_PART = 2;
const FILTER: Record<OfficeFormat, string> = {
  docx: 'writer_pdf_Export',
  xlsx: 'calc_pdf_Export',
};

/** LibreOffice chỉ cho một tiến trình dùng chung một hồ sơ cấu hình nên chuyển lần lượt từng file. */
let tail: Promise<unknown> = Promise.resolve();
export function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = tail.then(task, task);
  tail = result.catch(() => undefined);
  return result;
}

export function createLibreOfficeConverter(command = 'soffice'): PdfConverter {
  const profile = join(tmpdir(), 'qlns-soffice');
  return (input, format) =>
    exclusive(async () => {
      await mkdir(profile, { recursive: true });
      const dir = await mkdtemp(join(tmpdir(), 'qlns-pdf-'));
      try {
        await writeFile(join(dir, `in.${format}`), input);
        const options = JSON.stringify({
          SelectPdfVersion: { type: 'long', value: String(PDF_A_PART) },
        });
        await run(
          command,
          [
            '--headless',
            '--norestore',
            '--nolockcheck',
            `-env:UserInstallation=${pathToFileURL(profile).href}`,
            '--convert-to',
            `pdf:${FILTER[format]}:${options}`,
            '--outdir',
            dir,
            join(dir, `in.${format}`),
          ],
          { timeout: 120_000, env: { ...process.env, HOME: profile } },
        );
        const pdf = await readFile(join(dir, 'in.pdf'));
        // Thiếu khai báo PDF/A trong metadata thì không dùng được để trình ký số.
        if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-')) || !pdf.includes('pdfaid:part')) {
          throw new Error('Kết quả không phải PDF/A');
        }
        return pdf;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !(await exists(dir, 'in.pdf'))) {
          throw new AppError(
            503,
            'PDF_UNAVAILABLE',
            'Máy chủ chưa cài LibreOffice nên chưa chuyển được PDF/A.',
          );
        }
        console.error('Chuyển PDF/A thất bại:', error);
        throw new AppError(
          500,
          'PDF_FAILED',
          'Không chuyển được sang PDF/A. Hãy kiểm tra file mẫu rồi thử lại.',
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
}

const exists = (dir: string, name: string) =>
  readFile(join(dir, name)).then(
    () => true,
    () => false,
  );
