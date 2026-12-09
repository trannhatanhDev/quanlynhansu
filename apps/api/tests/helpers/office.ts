import PizZip from 'pizzip';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/** File .docx tối thiểu để test. */
export function makeDocx(body: string): Buffer {
  const zip = new PizZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`,
  );
  return zip.generate({ type: 'nodebuffer' });
}

export function textOf(docx: Buffer): string {
  const xml = new PizZip(docx).files['word/document.xml']!.asText();
  return [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)]
    .map((m) => m[1])
    .join('')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

/**
 * Mẫu CV01 giả tự dựng, đủ 8 trường như bản đầu tiên. Test không đọc samples/CV01.docx
 * vì người dùng sửa file đó theo mẫu thật của trường (đổi bộ trường), làm test lệch theo.
 */
export function makeCv01(): Buffer {
  const p = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
  return makeDocx(
    [
      p('Kính gửi: {trinh_do} {ho_ten}'),
      p('Chức vụ: {chuc_vu}, {don_vi}'),
      p('Theo Quyết định số {so_qd_cu} ngày {ngay_qd_cu}'),
      p('Nhiệm kỳ {thoi_han} năm. Đến hết ngày {den_ngay}'),
    ].join(''),
  );
}
