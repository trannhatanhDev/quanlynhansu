/** Trộn mẫu Word. Code không đụng tới font, lề hay định dạng của mẫu. */
import Docxtemplater from 'docxtemplater';
import InspectModule from 'docxtemplater/js/inspect-module.js';
import PizZip from 'pizzip';
import { assertFieldName, templateError, type ScanResult } from './placeholders.js';

const MAX_UNZIPPED = 100 * 1024 * 1024;

export function openOfficeZip(buffer: Buffer, mainPart: string): PizZip {
  let zip: PizZip;
  try {
    zip = new PizZip(buffer);
  } catch {
    throw templateError('Không đọc được file.');
  }
  const entries = Object.values(zip.files);
  const size = entries.reduce(
    (total, entry) =>
      total + ((entry as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0),
    0,
  );
  if (size > MAX_UNZIPPED) throw templateError('File giải nén quá lớn.');
  if (!zip.files[mainPart]) throw templateError('File không đúng định dạng Word hoặc Excel.');
  if (entries.some((e) => e.name.toLowerCase().includes('vbaproject'))) {
    throw templateError('Không nhận file có macro.');
  }
  return zip;
}

type Tags = { [name: string]: Tags };

function compile(buffer: Buffer, modules: object[] = []) {
  const zip = openOfficeZip(buffer, 'word/document.xml');
  try {
    return new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      modules: modules as never,
      nullGetter: () => '',
    });
  } catch (error) {
    const details = (
      error as { properties?: { errors?: { properties?: { explanation?: string } }[] } }
    ).properties?.errors;
    const explain = details?.map((e) => e.properties?.explanation).filter(Boolean)[0];
    throw templateError(
      `Mẫu sai cú pháp trường, hãy kiểm tra các dấu { }.${explain ? ` Chi tiết: ${explain}` : ''}`,
    );
  }
}

export function scanDocx(buffer: Buffer): ScanResult {
  // Khai báo kiểu của thư viện là class nhưng thực tế gọi như hàm.
  const inspector = (InspectModule as unknown as () => { getAllTags(): unknown })();
  compile(buffer, [inspector]);

  // {@...} chèn thẳng XML vào văn bản nên không cho phép.
  const parts = (inspector as unknown as { fullInspected: Record<string, { postparsed: unknown }> })
    .fullInspected;
  if (JSON.stringify(Object.values(parts).map((p) => p.postparsed)).includes('"module":"rawxml"')) {
    throw templateError('Mẫu không được dùng cú pháp {@...}.');
  }

  const scan: ScanResult = { scalars: [], lists: {} };
  for (const [name, children] of Object.entries(inspector.getAllTags() as Tags)) {
    assertFieldName(name);
    const inner = Object.keys(children);
    if (inner.length === 0) {
      scan.scalars.push(name);
      continue;
    }
    for (const child of inner) {
      assertFieldName(child);
      if (Object.keys(children[child] ?? {}).length > 0) {
        throw templateError('Chưa hỗ trợ bảng lặp lồng nhau.');
      }
    }
    scan.lists[name] = inner;
  }
  return scan;
}

export type RenderData = Record<string, string | Record<string, string>[]>;

export function renderDocx(template: Buffer, data: RenderData): Buffer {
  const doc = compile(template);
  doc.render(data);
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}
