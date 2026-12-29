import PizZip from 'pizzip';

/** Tên file bên trong gói Office, trừ phần thông tin chung (giờ sửa, người sửa…). */
const contentNames = (zip: PizZip) =>
  Object.values(zip.files)
    .filter((f) => !f.dir && !f.name.startsWith('docProps/'))
    .map((f) => f.name)
    .sort();

/** Hai file Word, Excel có cùng nội dung; giờ ghi trong gói và thông tin chung không tính. */
export function sameOfficeContent(a: Buffer, b: Buffer): boolean {
  if (a.equals(b)) return true;
  try {
    const [left, right] = [new PizZip(a), new PizZip(b)];
    const names = contentNames(left);
    if (names.join('\n') !== contentNames(right).join('\n')) return false;
    return names.every((n) => left.file(n)!.asBinary() === right.file(n)!.asBinary());
  } catch {
    // Không đọc được thì coi như khác, để bản mới vẫn được ghi.
    return false;
  }
}
