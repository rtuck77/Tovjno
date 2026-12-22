// Малък четец и писач на .xlsx, без външни библиотеки и без интернет.
const td = new TextDecoder(), te = new TextEncoder();
const unesc = (s) => s.replace(/&(#x[\da-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e] ?? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)));
const esc = (s) => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ---------- ZIP ---------- */
async function unzip(buf) {
  const v = new DataView(buf), n = buf.byteLength;
  let e = n - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Файлът не е Excel .xlsx.');
  const files = new Map();
  let p = v.getUint32(e + 16, true);
  for (let i = 0, c = v.getUint16(e + 10, true); i < c; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('Файлът е повреден.');
    const m = v.getUint16(p + 10, true), cs = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    files.set(td.decode(new Uint8Array(buf, p + 46, nl)).replaceAll('\\', '/'), { m, cs, off });
    p += 46 + nl + xl + cl;
  }
  return async (name) => {
    const f = files.get(name) ?? files.get(name.replace(/^\//, ''));
    if (!f) return null;
    const at = f.off + 30 + v.getUint16(f.off + 26, true) + v.getUint16(f.off + 28, true), raw = new Uint8Array(buf, at, f.cs);
    if (f.m === 0) return td.decode(raw);
    if (!('DecompressionStream' in globalThis)) throw new Error('Това устройство е по-старо и не чете Excel. Запази списъка като CSV и го зареди пак.');
    return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
}
const colIdx = (r) => { let n = 0; for (const c of r) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
const texts = (x) => [...x.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => unesc(m[1])).join('');
const attr = (t, a) => t.match(new RegExp(`(?:^|\\s)${a}="([^"]*)"`))?.[1];

// → [{ name, grid: [[…текст…]] }], само видимите листове
export async function readXlsx(buf) {
  const get = await unzip(buf), wb = await get('xl/workbook.xml');
  if (!wb) throw new Error('Файлът не е Excel .xlsx.');
  const rels = new Map([...((await get('xl/_rels/workbook.xml.rels')) ?? '').matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target')]));
  const ss = [...((await get('xl/sharedStrings.xml')) ?? '').matchAll(/<(?:\w+:)?si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((m) => texts(m[1] ?? ''));
  const out = [];
  for (const m of wb.matchAll(/<(?:\w+:)?sheet\s([^>]*)>/g)) {
    if (/hidden/i.test(attr(m[1], 'state') ?? '')) continue;
    const t = rels.get(attr(m[1], 'r:id')) ?? '', x = await get(t.startsWith('/') ? t.slice(1) : 'xl/' + t);
    if (!x) continue;
    const grid = [];
    for (const r of x.matchAll(/<(?:\w+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const row = [];
      for (const c of r[1].matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const a = c[1] ?? '', ref = attr(a, 'r'), i = ref ? colIdx(ref.replace(/\d+/g, '')) : row.length, ty = attr(a, 't'), body = c[2] ?? '';
        const val = body.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
        let v = ty === 's' ? ss[+val] ?? '' : ty === 'inlineStr' ? texts(body) : val == null ? '' : unesc(val);
        if ((!ty || ty === 'n') && /e/i.test(v) && Number.isFinite(+v)) v = Number.isInteger(+v) ? BigInt(Math.round(+v)).toString() : String(+(+v).toPrecision(15));
        else if ((!ty || ty === 'n') && /\.\d{10,}$/.test(v)) v = String(+(+v).toPrecision(15));
        row[i] = v;
      }
      grid.push(Array.from(row, (z) => z ?? ''));
    }
    out.push({ name: unesc(attr(m[1], 'name') ?? ''), grid });
  }
  return out;
}

/* ---------- Запис ---------- */
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const colName = (i) => (i > 25 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
// sheets: [{ name, widths:[…], rows:[[стойност | {v, s}]] }]; s: 1 = удебелен, 2 = червен, 3 = оранжев, 4 = зелен, 5 = заглавие
export function writeXlsx(sheets) {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'http://schemas.openxmlformats.org/', M = NS + 'spreadsheetml/2006/main', R = NS + 'officeDocument/2006/relationships';
  const files = [
    ['[Content_Types].xml', `<Types xmlns="${NS}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<workbook xmlns="${M}" xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${NS}package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<styleSheet xmlns="${M}"><fonts count="6"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFA61E2D"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFAB4500"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF00603F"/><name val="Calibri"/></font><font><b/><sz val="15"/><color rgb="FF063B2D"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6">${[0, 1, 2, 3, 4, 5].map((f) => `<xf fontId="${f}" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf>`).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, `<worksheet xmlns="${M}">${s.freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${s.freeze}" topLeftCell="A${s.freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : ''}${s.widths ? `<cols>${s.widths.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${s.rows.map((r, y) => `<row r="${y + 1}">${r.map((c, x) => {
      const o = c && typeof c === 'object' ? c : { v: c }, st = o.s ? ` s="${o.s}"` : '', ref = colName(x) + (y + 1);
      return o.v == null || o.v === '' ? '' : typeof o.v === 'number' ? `<c r="${ref}"${st}><v>${o.v}</v></c>` : `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${esc(o.v)}</t></is></c>`;
    }).join('')}</row>`).join('')}</sheetData></worksheet>`]),
  ];
  const parts = [], dir = []; let off = 0;
  for (const [name, xml] of files) {
    const n = te.encode(name), d = te.encode(head + xml), h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46)), k = crc(d);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 0x5c21, true); h.setUint32(14, k, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint16(14, 0x5c21, true); c.setUint32(16, k, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, n.length, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), n, d); dir.push(new Uint8Array(c.buffer), n); off += 30 + n.length + d.length;
  }
  const ds = dir.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, ds, true); e.setUint32(16, off, true);
  const all = [...parts, ...dir, new Uint8Array(e.buffer)], res = new Uint8Array(all.reduce((s, x) => s + x.length, 0)); let p = 0;
  for (const x of all) { res.set(x, p); p += x.length; }
  return res;
}
