// Разчитане на кодове от опаковки. Чисти функции, без DOM.
// Правило: ако нещо не е еднозначно, връщаме „не знам“, а не предположение.
export const GS = '\x1d';

/* ---------- Контролна цифра ---------- */
export function gtinOk(s) {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(s) || /^0+$/.test(s)) return false;
  const d = s.padStart(14, '0');
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += +d[i] * (i % 2 ? 1 : 3);
  return (10 - (sum % 10)) % 10 === +d[13];
}
export const gtin14 = (s) => { const t = String(s ?? '').replace(/\s/g, ''); return gtinOk(t) ? t.padStart(14, '0') : null; };
export const shortGtin = (g) => (g && g[0] === '0' ? g.slice(1) : g);

/* ---------- Дати ---------- */
const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const lastDay = (y, m) => new Date(y, m, 0).getDate();
// ГГММДД → 'YYYY-MM-DD'; ден 00 значи последния ден на месеца.
export function gsDate(s) {
  if (!/^\d{6}$/.test(s)) return null;
  const yy = +s.slice(0, 2), y = yy > 80 ? 1900 + yy : 2000 + yy, m = +s.slice(2, 4), d = +s.slice(4);
  if (m < 1 || m > 12 || d > lastDay(y, m)) return null;
  return `${y}-${pad(m)}-${pad(d || lastDay(y, m))}`;
}
export function addMonths(isoDay, n) {
  const [y, m, d] = isoDay.split('-').map(Number), t = new Date(y, m - 1 + n, 1), yy = t.getFullYear(), mm = t.getMonth() + 1;
  return `${yy}-${pad(mm)}-${pad(Math.min(d, lastDay(yy, mm)))}`;
}
export function expText(e) {
  if (!e) return 'не се чете';
  const [y, m, d] = e.split('-').map(Number);
  return d === lastDay(y, m) ? `${pad(m)}.${y}` : `${pad(d)}.${pad(m)}.${y}`;
}
// 'expired' | 'soon' | 'ok' | 'unknown'. Годна е до края на деня, отпечатан като срок.
export function expState(e, today, months = 3) {
  if (!e) return 'unknown';
  if (e < today) return 'expired';
  return e <= addMonths(today, months) ? 'soon' : 'ok';
}

/* ---------- GS1 ---------- */
const FIX = { '00': 18, '01': 14, '02': 14, 11: 6, 12: 6, 13: 6, 15: 6, 16: 6, 17: 6, 20: 2 };
const VAR = { 10: 20, 21: 20, 22: 20, 30: 8, 37: 8, 240: 30, 241: 30, 250: 30, 251: 30, 710: 20, 711: 20, 712: 20, 713: 20, 714: 20, 715: 20, 716: 20 };
for (let i = 90; i < 100; i++) VAR[i] = i === 90 ? 30 : 90;
const DATES = new Set(['11', '12', '13', '15', '16', '17']);
const CHARS = /^[\x21-\x7e]+$/;
const DIG = new Set(['30', '37']);

function aiAt(s, i) {
  for (const n of [2, 3]) { const a = s.slice(i, i + n); if (a.length === n) { if (FIX[a]) return [a, FIX[a], true]; if (VAR[a]) return [a, VAR[a], false]; } }
  return null;
}
const valOk = (a, v) => (a === '01' || a === '02' ? gtinOk(v) && v.length === 14 : DATES.has(a) ? gsDate(v) != null : a in FIX || DIG.has(a) ? /^\d+$/.test(v) : CHARS.test(v));

// Всички възможни разчитания. exact = разделителите в кода са достоверни (камера, правилно настроен скенер).
const CAP = 400;
function parses(s, exact, cap = CAP) {
  const out = [];
  (function go(i, acc) {
    if (out.length >= cap) return;
    while (s[i] === GS) i++;
    if (i >= s.length) { if (acc.length) out.push(Object.fromEntries(acc)); return; }
    const a = aiAt(s, i);
    if (!a) return;
    const [ai, len, fixed] = a, st = i + ai.length;
    const add = (v, next) => { const prev = acc.find((x) => x[0] === ai); if (valOk(ai, v) && (!prev || prev[1] === v)) go(next, prev ? acc : [...acc, [ai, v]]); };
    if (fixed) { const v = s.slice(st, st + len); if (v.length === len && !v.includes(GS)) add(v, st + len); return; }
    const g = s.indexOf(GS, st), stop = g < 0 ? s.length : g;
    if (stop > st && stop - st <= len) add(s.slice(st, stop), stop);
    if (!exact) for (let e = st + 1; e < Math.min(stop, st + len + 1); e++) if (aiAt(s, e)) add(s.slice(st, e), e);
  })(0, []);
  return out;
}

const same = (list, k) => (new Set(list.map((p) => p[k] ?? '')).size === 1 ? list[0][k] ?? null : undefined);

// scan: { text, fmt: 'DataMatrix' | 'EAN13' | …, from: 'camera' | 'key' }
// → { kind:'pack', gtin, serial, batch, exp, key, unsure:[…] } | { kind:'plain', gtin } | { kind:'bad', why }
export function readCode({ text, fmt = '', from = 'camera' }) {
  let s = String(text ?? '').replace(/^\ufeff/, '').replace(/[\r\n\t]+$/, '');
  if (!s) return { kind: 'bad', why: 'empty' };
  if (/[\u0400-\u04ff]/.test(s)) return { kind: 'bad', why: 'cyrillic' };
  s = s.replace(/^\][A-Za-z]\d/, '').replace(/^\u00e8|^\xf1/, '');
  // Някои скенери пращат разделителя като видим знак
  s = s.replace(/<GS>|\{GS\}|\\x1d|\u241d|\u2194/gi, GS).replace(/^\x1d+/, '').trim();
  if (/^\(01\)/.test(s)) s = s.replace(/\((\d{2,3})\)/g, (_, a, at) => (at ? GS : '') + a);
  const oneD = /^(EAN|UPC)/.test(fmt.replace(/[-_]/g, ''));
  if (oneD || /^\d{8}$|^\d{12,14}$/.test(s)) {
    if (!gtinOk(s)) return { kind: 'bad', why: 'check' };
    const g = s.padStart(14, '0');
    return g[0] !== '0' ? { kind: 'bad', why: 'case' } : { kind: 'plain', gtin: g };
  }
  if (!s.startsWith('01') || !/^\d{16}/.test(s)) {
    // GTIN не е задължително първи, но трябва да го има
    const p = parses(s, true).find((x) => x['01']);
    if (!p) return { kind: 'bad', why: /^00\d{18}/.test(s) || /^02\d{14}/.test(s) ? 'case' : 'notgs1' };
  } else if (!gtinOk(s.slice(2, 16))) return { kind: 'bad', why: 'check' };
  const exact = from === 'camera' || s.includes(GS);
  let list = parses(s, exact);
  const many = list.length >= CAP; // твърде много възможности: не гадаем
  if (!exact) { // разделителят е изгубен: предпочитаме разчитане с всичките четири полета
    const full = list.filter((p) => p['01'] && p[17] && p[10] && p[21]);
    if (full.length) list = full;
  }
  list = list.filter((p) => p['01']);
  if (!list.length) return { kind: 'bad', why: 'notgs1' };
  const gtin = same(list, '01');
  if (!gtin) return { kind: 'bad', why: 'notgs1' };
  if (gtin[0] !== '0') return { kind: 'bad', why: 'case' };
  const unsure = [], get = (k, n) => { const v = many ? undefined : same(list, k); if (v === undefined) { unsure.push(n); return null; } return v; };
  const serial = get('21', 'serial'), batch = get('10', 'batch'), e = get('17', 'exp');
  const hasSerial = list.some((p) => p[21]);
  if (!hasSerial) return { kind: 'plain', gtin, batch, exp: e ? gsDate(e) : null, unsure, dm: true };
  // Ключът е целият код без разделители: еднакъв е и от камера, и от скенер, който губи разделителя.
  return { kind: 'pack', gtin, serial, batch, exp: e ? gsDate(e) : null, key: s.replaceAll(GS, ''), unsure };
}
export const WHY = {
  empty: 'Празен код.',
  cyrillic: 'Скенерът пише на кирилица. Смени клавиатурата на устройството на английски и сканирай пак.',
  check: 'Кодът е прочетен грешно. Сканирай пак.',
  case: 'Това е код на кашон. Сканирай отделните кутии.',
  notgs1: 'Това не е кодът на лекарството. Потърси квадратния код с точки.',
};
