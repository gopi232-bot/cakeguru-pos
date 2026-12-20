import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { fmtCell } from './report-filters.js';

export function zipFiles(files) {
  const parts = [],
    central = [];
  let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name),
      raw = Buffer.from(f.data),
      comp = deflateRawSync(raw),
      crc = crc32(raw) >>> 0;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(8, 8);
    h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(comp.length, 18);
    h.writeUInt32LE(raw.length, 22);
    h.writeUInt16LE(name.length, 26);
    parts.push(h, name, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(off, 42);
    central.push(c, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
export const xmlEsc = s =>
  String(s ?? '')
    .replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch])
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
export const colName = i => {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};
// Styles: 0 plain, 1 bold, 2 number with 2 decimals, 3 bold number, 4 grey italic (min / max / avg), 5 grey italic number.
export const XLSX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><i/><sz val="11"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
export function xlsxSheet(rows, { freeze = 0 } = {}) {
  // rows: [[{ v, num, style }]]
  const widths = [];
  const body = rows
    .map(
      (cells, ri) =>
        `<row r="${ri + 1}">${cells
          .map((c, ci) => {
            if (c == null || c.v == null || c.v === '') return '';
            widths[ci] = Math.max(widths[ci] || 8, Math.min(50, String(c.v).length + 2));
            const ref = `${colName(ci)}${ri + 1}`;
            return c.num
              ? `<c r="${ref}" s="${c.style || 0}"><v>${Number(c.v)}</v></c>`
              : `<c r="${ref}" t="inlineStr" s="${c.style || 0}"><is><t xml:space="preserve">${xmlEsc(c.v)}</t></is></c>`;
          })
          .join('')}</row>`,
    )
    .join('');
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w || 8}" customWidth="1"/>`).join('')}</cols>` : '';
  const view = freeze
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${view}${cols}<sheetData>${body}</sheetData></worksheet>`;
}
export const NUMERIC_FMTS = ['money', 'num', 'int', 'pct', 'hours'];
export function xlsxCell(v, fmt, bold, muted) {
  if (v == null || v === '') return null;
  const numeric = NUMERIC_FMTS.includes(fmt) && typeof v !== 'boolean' && v !== '' && !isNaN(Number(v));
  if (numeric) return { v: Number(v), num: true, style: muted ? 5 : fmt === 'int' ? (bold ? 1 : 0) : bold ? 3 : 2 };
  return { v: fmt === 'date' || fmt === 'datetime' ? fmtCell(v, fmt) : String(v), style: muted ? 4 : bold ? 1 : 0 };
}
// A plain workbook from [{ name, xml }] sheets.
export function xlsxBook(sheets) {
  return zipFiles(xlsxParts(sheets));
}
export function unzipFiles(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 66000; i--)
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(end + 10),
    files = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('bad zip');
    const method = buf.readUInt16LE(at + 10),
      comp = buf.readUInt32LE(at + 20),
      nameLen = buf.readUInt16LE(at + 28),
      extra = buf.readUInt16LE(at + 30),
      note = buf.readUInt16LE(at + 32),
      local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28),
      raw = buf.subarray(start, start + comp);
    files.set(name, () => (method === 8 ? inflateRawSync(raw, { maxOutputLength: 40 * 1024 * 1024 }) : raw).toString('utf8'));
    at += 46 + nameLen + extra + note;
  }
  return files;
}
export const xmlText = s =>
  String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
export const xmlPlain = s => s.replace(/<(\/?)[A-Za-z0-9]+:(sheet|sheets|row|c|v|t|is|si|r)\b/g, '<$1$2');
export const allText = s => [...s.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => xmlText(x[1])).join('');
export const colIndex = ref => {
  let n = 0;
  for (const ch of String(ref).replace(/\d+/g, '').toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
};
// The first sheet as [{ row, cells: [text by column] }].
export function readFirstSheet(buf) {
  const files = unzipFiles(buf),
    read = name => files.get(name)?.();
  const book = xmlPlain(read('xl/workbook.xml') || ''),
    rels = read('xl/_rels/workbook.xml.rels') || '';
  const rid = /<sheet\b[^>]*r:id="([^"]+)"/.exec(book)?.[1];
  const target =
    rid &&
    [...rels.matchAll(/<Relationship\b[^>]*>/g)]
      .map(x => x[0])
      .find(x => x.includes(`Id="${rid}"`))
      ?.match(/Target="([^"]+)"/)?.[1];
  const path = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target}`) : 'xl/worksheets/sheet1.xml';
  const sheet = read(path);
  if (!sheet) throw new Error('no sheet');
  const shared = [...xmlPlain(read('xl/sharedStrings.xml') || '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(x => allText(x[1]));
  const out = [];
  for (const r of xmlPlain(sheet).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row = Number(/\br="(\d+)"/.exec(r[1])?.[1]) || out.length + 1,
      cells = [];
    for (const c of (r[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+\d+)"/.exec(c[1])?.[1],
        type = /\bt="(\w+)"/.exec(c[1])?.[1],
        body = c[2] || '';
      if (!ref) continue;
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      cells[colIndex(ref)] = String(type === 's' ? (shared[Number(v)] ?? '') : type === 'inlineStr' ? allText(body) : v != null ? xmlText(v) : '').trim();
    }
    if (cells.some(Boolean)) out.push({ row, cells });
  }
  return out;
}
// R78: the menu sheet. The headers are the format; the serial number is the till's short code and ties a row back to an item.
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export function xlsxParts(sheets) {
  return [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', data: XLSX_STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml })),
  ];
}
