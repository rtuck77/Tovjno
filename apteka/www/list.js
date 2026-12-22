// Списъкът от програмата на аптеката: разчитане, избор на колони, предупреждения. Чисти функции.
import { gtin14 } from './gs1.js';
import { readXlsx } from './xlsx.js';

export const round = (n) => Math.round(n * 1000) / 1000;
// „1 234,50“, „1.234,50“, „1,234.50“, „12 бр.“ → число; всичко неясно → null
export function num(v) {
  let s = String(v ?? '').replace(/[\s\u00a0\u202f']/g, '').replace(/(бр|оп|кут|pcs)\.?$/i, '');
  if (!/^[-+]?[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
  if (c >= 0 && d >= 0) s = c > d ? s.replaceAll('.', '').replace(',', '.') : s.replaceAll(',', '');
  else if (c >= 0) s = (s.match(/,/g).length > 1) ? s.replaceAll(',', '') : s.replace(',', '.');
  else if ((s.match(/\./g) ?? []).length > 1) s = s.replaceAll('.', '');
  return Number.isFinite(+s) ? round(+s) : null;
}

export async function readFile(buf, name = '') {
  const b = new Uint8Array(buf);
  if (b[0] === 0x50 && b[1] === 0x4b) return (await readXlsx(buf)).filter((s) => s.grid.length);
  if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error('Това е стар Excel файл (.xls). Отвори го и го запази като .xlsx или CSV.');
  if (b[0] === 0x25 && b[1] === 0x50) throw new Error('Това е PDF. От аптечната програма избери запис в Excel или CSV.');
  let t;
  if (b[0] === 0xff && b[1] === 0xfe) t = new TextDecoder('utf-16le').decode(b);
  else try { t = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { t = new TextDecoder('windows-1251').decode(b); }
  return [{ name, grid: splitText(t) }];
}

export function splitText(text) {
  const t = text.replace(/^\ufeff/, ''), head = t.split(/\r?\n/).filter((l) => l.trim() && !/^sep=/i.test(l)).slice(0, 30);
  const d = ['\t', ';', '|', ','].map((c) => [c, head.filter((l) => l.includes(c)).length]).sort((a, b) => b[1] - a[1])[0], delim = d[1] ? d[0] : '\t';
  const grid = []; let row = [], cur = '', q = false;
  for (let i = 0; i <= t.length; i++) {
    const c = t[i];
    if (q && c !== undefined) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"' && !cur.trim()) { q = true; cur = ''; }
    else if (c === delim || c === '\n' || c === undefined) { row.push(cur.replace(/\r$/, '').trim()); cur = ''; if (c !== delim) { if (row.some(Boolean) && !/^sep=/i.test(row[0])) grid.push(row); row = []; } }
    else cur += c;
  }
  return grid;
}

const H = {
  name: /^(име|наимен|артикул|продукт|стока|лекарств|медикамент|препарат|описание|name|item|product|description)/i,
  code: /(баркод|бар-?\s?код|barcode|gtin|\bean)/i,
  qty: /^(количеств|кол(?!\p{L})|к-во|бр(?!\p{L})|брой(?!\p{L})|наличн|остатък|салдо|по програма|очаквано|qty|quantity|count|stock)/iu,
  zone: /^(зона|склад|място|обект|локация|рафт|zone|location)/i,
};
const cell = (r, i) => (i >= 0 ? String(r[i] ?? '').trim() : '');

// Намира заглавния ред и колоните. Колоната с кода се избира по контролната цифра, не само по заглавието.
export function guessCols(grid) {
  let head = -1, best = 0;
  grid.slice(0, 25).forEach((r, i) => { const n = Object.values(H).filter((re) => r.some((c) => re.test(String(c ?? '').trim()))).length; if (n > best && n >= 2) { best = n; head = i; } });
  const h = head >= 0 ? grid[head] : [], body = grid.slice(head + 1), W = grid.reduce((m, r) => Math.max(m, r.length), 0), cols = { name: -1, code: -1, qty: -1, zone: -1 };
  for (const k of ['code', 'qty', 'zone', 'name']) { const used = Object.values(cols); cols[k] = h.findIndex((c, i) => !used.includes(i) && H[k].test(String(c ?? '').trim())); }
  const S = body.slice(0, 400), rate = (i, f) => S.filter((r) => f(cell(r, i))).length;
  let g = 0, gi = -1;
  for (let i = 0; i < W; i++) { const n = rate(i, (v) => gtin14(v)); if (n > g) { g = n; gi = i; } }
  if (gi >= 0 && g > (cols.code >= 0 ? rate(cols.code, (v) => gtin14(v)) : 0)) cols.code = gi;
  if (cols.name === cols.code) cols.name = -1;
  if (cols.name < 0) { let bl = 2; for (let i = 0; i < W; i++) { if ([cols.code, cols.qty, cols.zone].includes(i)) continue; const l = S.reduce((s, r) => s + (/\p{L}/u.test(cell(r, i)) ? cell(r, i).length : 0), 0) / Math.max(1, S.length); if (l > bl) { bl = l; cols.name = i; } } }
  // Количеството не се налучква при няколко числови колони: тогава човекът избира.
  const nums = []; for (let i = 0; i < W; i++) if (![cols.code, cols.name, cols.zone].includes(i) && rate(i, (v) => num(v) != null) > S.length * 0.6) nums.push(i);
  if (cols.qty < 0 && nums.length === 1) cols.qty = nums[0];
  return { head, cols, width: W, heads: Array.from({ length: W }, (_, i) => String(h[i] ?? '').trim() || `Колона ${i + 1}`) };
}

// → { products: [{ pid, name, gtin, qty, zones }], warn: [{ kind, text, rows }], total, zones }
export function buildList(grid, { head, cols }) {
  const by = new Map(), warn = {}, zones = new Set();
  const w = (k, text, line) => ((warn[k] ??= { kind: k, text, rows: [] }).rows.push(line));
  let sum = 0, declared = null;
  grid.slice(head + 1).forEach((r, i) => {
    const line = head + 2 + i, name = cell(r, cols.name).replace(/\s+/g, ' '), raw = cell(r, cols.code), q = cell(r, cols.qty);
    if (!name && !raw) { if (num(q) != null) declared = num(q); return; }
    if (/^(общо|всичко|сума|total)(?!\p{L})/iu.test(name) && !gtin14(raw)) { declared = num(q) ?? declared; return; }
    const gtin = gtin14(raw);
    if (raw && !gtin) w(/e\+/i.test(raw) ? 'sci' : 'code', /e\+/i.test(raw) ? 'Excel е повредил баркода (вид 3,8E+12)' : 'Баркод с грешна контролна цифра', line);
    if (!raw) w('nocode', 'Няма баркод', line);
    const qty = num(q);
    if (qty == null) w('qty', 'Неясно количество', line);
    else if (qty < 0) w('neg', 'Отрицателно количество', line);
    const pid = gtin ?? 'n:' + name.toLowerCase(), z = cell(r, cols.zone);
    const p = by.get(pid) ?? { pid, name: name || `Код ${raw}`, gtin, qty: 0, zones: null };
    if (by.has(pid)) { if (name && p.name.toLowerCase() !== name.toLowerCase()) w('dupname', 'Един баркод, различни имена', line); }
    if (qty == null) p.qty = null;
    else { if (p.qty != null) p.qty = round(p.qty + qty); sum = round(sum + qty); }
    if (z) { zones.add(z); (p.zones ??= {})[z] = round((p.zones[z] ?? 0) + (qty ?? 0)); }
    by.set(pid, p);
  });
  const products = [...by.values()];
  // Контролна сума: сборът по продукти трябва да е равен на сбора по редове.
  const check = round(products.reduce((s, p) => s + (p.qty ?? 0), 0));
  if (check !== sum && !products.some((p) => p.qty == null)) w('sum', 'Сборът не излиза', 0);
  if (declared != null && declared !== sum) w('declared', `Във файла пише общо ${declared}, а редовете дават ${sum}`, 0);
  return { products, warn: Object.values(warn), total: sum, zones: [...zones] };
}
