// Сверка: разчитане на списъци и сравняване на очаквано с преброено.
// Само чисти функции, без DOM: тества се с `node --test tests/*.test.mjs` (виж tests/match.test.mjs).

/* ---------- Нормализиране на имена ---------- */
// „Кока-Кола 1,5 Л.“ и „кока кола 1.5л“ трябва да се считат за едно и също.
export function norm(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/(\d),(\d)/g, '$1.$2')                 // 1,5 → 1.5
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')              // махни пунктуацията
    .replace(/(\d)\s+(?=\p{L})/gu, '$1')            // 1.5 л → 1.5л
    .replace(/\.(?!\d)/g, ' ')                      // точка, която не е в число
    .replace(/\s+/g, ' ')
    .trim();
}

function bigrams(s) {
  const t = ' ' + s + ' ', m = new Map();
  for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
  return m;
}

// Сходство 0..1 (коефициент на Дайс върху двойки букви). Издържа на дребни правописни разлики.
export function sim(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const A = bigrams(x), B = bigrams(y);
  let inter = 0, na = 0, nb = 0;
  for (const v of A.values()) na += v;
  for (const v of B.values()) nb += v;
  for (const [g, v] of A) if (B.has(g)) inter += Math.min(v, B.get(g));
  let s = (2 * inter) / (na + nb);
  // Различни числа (грамаж, обем) почти винаги значат различен артикул: 0.5л ≠ 1.5л.
  const nx = x.match(/\d+(\.\d+)?/g)?.join('|') || '', ny = y.match(/\d+(\.\d+)?/g)?.join('|') || '';
  if (nx && ny && nx !== ny) s *= 0.6;
  return s;
}

/* ---------- Числа ---------- */
export function num(v) {
  const s = String(v ?? '').replace(/\s/g, '').replace(',', '.').match(/-?\d+(\.\d+)?/);
  return s ? +s[0] : null;
}

/* ---------- Разчитане на таблица (CSV или копирано от Excel) ---------- */
function splitLine(line, d) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === d) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

const H = {
  name: /^(артикул|наименование|име|продукт|стока|описание|name|item|product|description)/i,
  qty: /^(количество|кол|бр|брой|наличност|очаквано|qty|quantity|count|stock)/i,
  code: /^(код|баркод|арт\.?\s*№|номер|sku|code|barcode|ean)/i,
  unit: /^(мярка|м\.?\s*ед|ед\.?|unit|uom)/i,
};

// Връща { rows: [{name, code, qty, unit}], cols, warnings }.
export function parseTable(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { rows: [], cols: null, warnings: ['Празен списък.'] };
  const cand = ['\t', ';', ','];
  const d = cand.map((c) => [c, lines.slice(0, 20).filter((l) => l.includes(c)).length]).sort((a, b) => b[1] - a[1])[0];
  const delim = d[1] ? d[0] : '\t';
  let grid = lines.map((l) => splitLine(l, delim));
  const width = Math.max(...grid.map((r) => r.length));
  let cols = { name: -1, qty: -1, code: -1, unit: -1 }, header = false;
  grid[0].forEach((h, i) => { for (const k of Object.keys(H)) if (cols[k] < 0 && H[k].test(h)) { cols[k] = i; header = true; } });
  const body = header ? grid.slice(1) : grid;
  const isNum = (v) => v !== '' && num(v) != null && /^[\s\d.,-]+(\s*\p{L}{0,4}\.?)?$/u.test(v);
  if (cols.qty < 0) { // колоната с най-много числа отдясно
    let best = -1, bn = 0;
    for (let i = width - 1; i >= 0; i--) { const n = body.filter((r) => isNum(r[i] ?? '')).length; if (n > bn && i !== cols.code) { bn = n; best = i; } }
    cols.qty = best;
  }
  if (cols.name < 0) { // най-дългият текст, който не е число
    let best = -1, bl = 0;
    for (let i = 0; i < width; i++) {
      if (i === cols.qty || i === cols.code) continue;
      const t = body.filter((r) => r[i] && !isNum(r[i])), l = t.reduce((s, r) => s + r[i].length, 0) / Math.max(1, body.length);
      if (l > bl) { bl = l; best = i; }
    }
    cols.name = best;
  }
  const warnings = [];
  if (cols.name < 0) warnings.push('Не открих колона с имена на артикули.');
  if (cols.qty < 0) warnings.push('Не открих колона с количества: всички ще са без очаквано количество.');
  const rows = body.map((r) => ({
    name: (r[cols.name] ?? '').trim(),
    code: cols.code >= 0 ? (r[cols.code] ?? '').trim() : '',
    qty: cols.qty >= 0 ? num(r[cols.qty]) : null,
    unit: cols.unit >= 0 ? (r[cols.unit] ?? '').trim() : '',
  })).filter((r) => r.name);
  return { rows, cols, header, warnings };
}

/* ---------- Сверка ---------- */
// list: [{name, code, qty, unit}] – очаквано; counted: [{item, cnt, unit, code?}] – записи от описа.
// links: {listIndex: countedKey | null} – ръчни поправки (null = „няма съответствие“).
// Връща редове: { exp, got, diff, status, score, key, manual }.
export const STATUS = {
  ok: 'съвпада', short: 'липса', over: 'излишък', missing: 'не е броен', extra: 'не е в списъка',
};

export function groupCounted(recs) {
  const m = new Map();
  for (const r of recs) {
    const k = norm(r.item);
    if (!k) continue;
    const g = m.get(k) || { key: k, item: r.item, cnt: 0, unit: r.unit || '', n: 0, unconf: false };
    g.cnt += +r.cnt || 0; g.n++; g.unconf ||= !!r.unconf;
    m.set(k, g);
  }
  return [...m.values()];
}

export function reconcile(list, recs, links = {}, min = 0.55) {
  const got = groupCounted(recs);
  const used = new Set(), pair = new Map();
  // 1) ръчните връзки имат предимство
  for (const [i, k] of Object.entries(links)) { pair.set(+i, k); if (k) used.add(k); }
  // 2) еднакъв код
  list.forEach((l, i) => {
    if (pair.has(i) || !l.code) return;
    const g = got.find((x) => !used.has(x.key) && recs.some((r) => norm(r.item) === x.key && r.code && r.code === l.code));
    if (g) { pair.set(i, g.key); used.add(g.key); }
  });
  // 3) най-сходните имена, алчно отгоре надолу
  const cands = [];
  list.forEach((l, i) => { if (!pair.has(i)) got.forEach((g) => { if (!used.has(g.key)) { const s = sim(l.name, g.item); if (s >= min) cands.push([s, i, g.key]); } }); });
  cands.sort((a, b) => b[0] - a[0]);
  const score = new Map();
  for (const [s, i, k] of cands) if (!pair.has(i) && !used.has(k)) { pair.set(i, k); used.add(k); score.set(i, s); }

  const rows = list.map((l, i) => {
    const k = pair.get(i), g = k ? got.find((x) => x.key === k) : null;
    const exp = l.qty, have = g ? g.cnt : 0;
    let status;
    if (!g) status = 'missing';
    else if (exp == null || have === exp) status = 'ok';
    else status = have < exp ? 'short' : 'over';
    return {
      i, name: l.name, code: l.code, unit: l.unit || g?.unit || '', exp, got: g ? have : null, diff: g && exp != null ? have - exp : exp != null ? -exp : null,
      status, key: k || null, item: g?.item || '', score: links[i] !== undefined ? 1 : score.get(i) ?? (g ? 1 : 0), manual: links[i] !== undefined, unconf: !!g?.unconf,
    };
  });
  got.filter((g) => !used.has(g.key)).forEach((g) => rows.push({
    i: null, name: '', code: '', unit: g.unit, exp: null, got: g.cnt, diff: null, status: 'extra', key: g.key, item: g.item, score: 0, manual: false, unconf: g.unconf,
  }));
  return { rows, counted: got };
}

// Най-добрият ред от списъка за дадено име (за подсказка при броене).
export function bestRow(list, name, min = 0.6) {
  let best = null, bs = 0;
  list.forEach((l) => { const s = sim(l.name, name); if (s > bs) { bs = s; best = l; } });
  return bs >= min ? best : null;
}
