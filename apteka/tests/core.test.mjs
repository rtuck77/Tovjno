import test from 'node:test';
import assert from 'node:assert/strict';
import { readCode, gtinOk, gsDate, expState, expText, addMonths, GS } from '../www/gs1.js';
import { num, splitText, guessCols, buildList, readFile } from '../www/list.js';
import { readXlsx, writeXlsx } from '../www/xlsx.js';
import { apply, replay, fresh, decide, totals, audit, issues, summary, report, Gate, pidOf } from '../www/core.js';

const mk = (b) => { const s = String(b).padStart(13, '0'); for (let c = 0; c < 10; c++) if (gtinOk(s + c)) return s + c; };
const A = mk(380012345001), B = mk(380012345002), T = '2026-12-22';
const pack = (g, sn, exp = '270200', lot = 'L2041') => `01${g}17${exp}10${lot}${GS}21${sn}`;

test('контролна цифра хваща всяка единична грешка', () => {
  for (let i = 0; i < 14; i++) for (let d = 0; d < 10; d++) if (+A[i] !== d) assert.equal(gtinOk(A.slice(0, i) + d + A.slice(i + 1)), false);
});
test('дати: ден 00, високосна, невъзможна', () => {
  assert.equal(gsDate('270200'), '2027-02-28'); assert.equal(gsDate('280229'), '2028-02-29'); assert.equal(gsDate('270229'), null); assert.equal(gsDate('271300'), null);
  assert.equal(expText('2027-02-28'), '02.2027'); assert.equal(expText('2027-02-10'), '10.02.2027'); assert.equal(addMonths('2026-11-30', 3), '2027-02-28');
  assert.equal(expState('2026-12-22', T), 'soon'); assert.equal(expState('2026-12-21', T), 'expired'); assert.equal(expState('2027-03-22', T), 'soon'); assert.equal(expState('2027-03-23', T), 'ok');
});
test('код от кутия, всякакъв ред на полетата', () => {
  const want = { gtin: A, serial: '730411', batch: 'L2041', exp: '2027-02-28' };
  for (const s of [pack(A, '730411'), `01${A}21730411${GS}10L2041${GS}17270200`, `01${A}21730411${GS}17270200${'10L2041'}`, ']d2' + pack(A, '730411'), `(01)${A}(21)730411(17)270200(10)L2041`]) {
    const r = readCode({ text: s }); assert.equal(r.kind, 'pack', s);
    for (const k in want) assert.equal(r[k], want[k], k + ' ' + s);
  }
});
test('сериен номер, който прилича на друго поле, не се реже при камера', () => {
  const r = readCode({ text: `01${A}2117270200101${GS}10L1${GS}17281200` });
  assert.equal(r.serial, '17270200101'); assert.equal(r.exp, '2028-12-31');
});
test('скенер без разделител: същият ключ; при съмнение „не знам“, никога грешен срок', () => {
  let wrong = 0, unsure = 0;
  let seed = 7; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n, ab = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ', str = (n) => Array.from({ length: n }, () => ab[rnd(34)]).join('');
  for (let i = 0; i < 4000; i++) {
    const sn = str(6 + rnd(14)), lot = str(3 + rnd(7)), ex = `${26 + rnd(5)}${String(1 + rnd(12)).padStart(2, '0')}00`;
    const f = { a: `21${sn}`, b: `10${lot}`, c: `17${ex}` }, ord = [['a', 'b', 'c'], ['a', 'c', 'b'], ['c', 'b', 'a'], ['b', 'c', 'a'], ['c', 'a', 'b'], ['b', 'a', 'c']][rnd(6)];
    const full = `01${A}` + ord.map((k, j) => f[k] + (k !== 'c' && j < 2 ? GS : '')).join('');
    const cam = readCode({ text: full }), key = readCode({ text: full.replaceAll(GS, ''), from: 'key' });
    assert.equal(cam.serial, sn); assert.equal(cam.batch, lot); assert.equal(cam.exp, gsDate(ex));
    assert.equal(key.kind, 'pack'); assert.equal(key.key, cam.key); assert.equal(key.gtin, A);
    for (const k of ['exp', 'batch', 'serial']) if (key[k] != null && key[k] !== cam[k]) wrong++;
    if (key.unsure.length) unsure++;
  }
  assert.equal(wrong, 0); assert.ok(unsure < 4000);
});
test('отказва: грешна цифра, кашон, кирилица, чужд код', () => {
  const bad = A.slice(0, 13) + ((+A[13] + 1) % 10), box = (() => { for (let c = 0; c < 10; c++) if (gtinOk('1' + A.slice(1, 13) + c)) return '1' + A.slice(1, 13) + c; })();
  assert.equal(readCode({ text: pack(bad, '1') }).why, 'check'); assert.equal(readCode({ text: pack(box, '1') }).why, 'case');
  assert.equal(readCode({ text: 'https://example.com' }).why, 'notgs1'); assert.equal(readCode({ text: '01Ш' }).why, 'cyrillic');
  assert.equal(readCode({ text: A.slice(1), fmt: 'EAN13' }).kind, 'plain'); assert.equal(readCode({ text: bad.slice(1), fmt: 'EAN-13' }).why, 'check');
});

/* ---------- Списък ---------- */
test('числа', () => { for (const [a, b] of [['1 234,50', 1234.5], ['1.234,50', 1234.5], ['1,234.50', 1234.5], ['12', 12], ['12 бр.', 12], ['-3', -3], ['', null], ['L20', null], ['0,333', 0.333]]) assert.equal(num(a), b, a); });
const csv = (rows) => ['Код;Наименование;Баркод;Цена;Количество;Склад', ...rows].join('\n');
test('CSV: колоните, баркодът пред вътрешния код, обединяване по зона', () => {
  const g = splitText(csv([`17;"Лекарство А; 500 мг";${A.slice(1)};4,20;8;Склад`, `17;"Лекарство А; 500 мг";${A.slice(1)};4,20;4;Отпред`, `18;Лекарство Б;${B.slice(1)};1,10;5;Склад`, ';Общо;;;17;'])), c = guessCols(g), l = buildList(g, c);
  assert.deepEqual(c.cols, { name: 1, code: 2, qty: 4, zone: 5 }); assert.equal(l.products.length, 2); assert.equal(l.products[0].qty, 12); assert.deepEqual(l.products[0].zones, { Склад: 8, Отпред: 4 }); assert.equal(l.total, 17); assert.deepEqual(l.warn, []);
});
test('предупреждава за повреден баркод, липсващо количество и несъвпадащ сбор', () => {
  const g = splitText(csv(['1;А;3,8E+12;1;2;', `2;Б;${B.slice(1)};1;;`, `3;В;${A.slice(1)};1;3;`, 'Общо;;;;9;'].map((x) => x))), l = buildList(g, guessCols(g)), k = l.warn.map((w) => w.kind);
  assert.ok(k.includes('sci') && k.includes('qty'), k.join());
});
test('няколко числови колони без заглавие: не налучква количеството', () => { const g = splitText(`${A.slice(1)};Лек А;3;4,20\n${B.slice(1)};Лек Б;5;1,10`), c = guessCols(g); assert.equal(c.cols.qty, -1); assert.equal(c.cols.code, 0); assert.equal(c.cols.name, 1); });
test('windows-1251 и xlsx туда и обратно', async () => {
  const enc = Uint8Array.from('Наименование;Количество\nЛекарство А;5', (c) => { const n = c.charCodeAt(0); return n < 128 ? n : n - 0x410 + 0xc0; });
  assert.equal((await readFile(enc.buffer))[0].grid[1][0], 'Лекарство А');
  const x = writeXlsx([{ name: 'Тест', rows: [['Име', 'Баркод', 'Брой'], ['A & <Б>', A.slice(1), 3.5], ['', '', 7]] }]);
  assert.deepEqual((await readXlsx(x.buffer))[0].grid, [['Име', 'Баркод', 'Брой'], ['A & <Б>', A.slice(1), '3.5'], ['', '', '7']]);
});

/* ---------- Броене ---------- */
const run = () => { const evs = []; let st = fresh(); const put = (e) => { const ev = { n: evs.length + 1, at: evs.length, ...e }; evs.push(ev); apply(st, ev); return ev; };
  const scan = (text, o = {}) => { const c = readCode({ text, ...o }), d = decide(st, c); if (d.act === 'count') put({ t: 'scan', ...c, zone: st.zone }); if (d.act === 'dup') put({ t: 'dup', key: c.key }); return d; };
  return { evs, put, scan, get st() { return st; } }; };
const L = [{ pid: A, name: 'Лекарство А 500 мг', gtin: A, qty: 12, zones: { Склад: 8, Отпред: 4 } }, { pid: B, name: 'Лекарство Б', gtin: B, qty: 2, zones: null }];
test('примерът от дизайна: 12 по програма, 11 преброени', () => {
  const r = run(); r.put({ t: 'list', products: L });
  for (let i = 0; i < 7; i++) r.scan(pack(A, 'S' + i)); r.put({ t: 'zone', zone: 'Отпред' }); for (let i = 0; i < 4; i++) r.scan(pack(A, 'F' + i));
  assert.equal(r.scan(pack(A, 'F3')).act, 'dup'); assert.equal(totals(r.st).get(A).qty, 11);
  const is = issues(r.st, T), s = is.find((i) => i.type === 'short');
  assert.equal(s.title, 'Липсва 1'); assert.equal(s.text, 'Склад 7 от 8 · Отпред 4 от 4'); assert.equal(s.where, 'Склад');
  assert.deepEqual(is.map((i) => i.type), ['short', 'soon', 'dup', 'none']); assert.ok(audit(r.evs, r.st).ok);
  r.put({ t: 'resolve', id: s.id }); assert.equal(issues(r.st, T).find((i) => i.type === 'short').resolved, true);
  r.scan(pack(A, 'S99')); const z = issues(r.st, T); assert.ok(!z.some((i) => i.type === 'short')); assert.equal(z.find((i) => i.type === 'zone').title, 'Разместени');
});
test('обикновен баркод след квадратен се отказва; преди него се отбелязва', () => {
  const r = run(); r.scan(pack(A, '1')); assert.equal(r.scan(A.slice(1), { fmt: 'EAN13' }).why, 'usedm');
  const q = run(); q.scan(A.slice(1), { fmt: 'EAN13' }); q.scan(pack(A, '1')); assert.ok(issues(q.st, T).some((i) => i.type === 'mixed'));
});
test('отмяна освобождава серийния номер', () => { const r = run(); r.scan(pack(A, '1')); r.put({ t: 'undo', ref: 1 }); assert.equal(totals(r.st).size, 0); assert.equal(r.scan(pack(A, '1')).act, 'count'); assert.ok(audit(r.evs, r.st).ok); });
test('непознат код се свързва с продукт, без да се губят преброените', () => {
  const r = run(); r.put({ t: 'list', products: [L[1], { pid: 'n:сироп', name: 'Сироп', gtin: null, qty: 1, zones: null }] }); r.scan(A.slice(1), { fmt: 'EAN13' });
  assert.ok(issues(r.st, T).some((i) => i.type === 'unknown')); r.put({ t: 'link', gtin: A, pid: 'n:сироп' });
  assert.deepEqual(issues(r.st, T).map((i) => i.type), ['none']); assert.equal(summary(r.st, T).ok, 1);
});
test('втората сметка хваща повреден дневник', () => { const r = run(); r.scan(pack(A, '1')); r.scan(pack(A, '2')); assert.ok(audit(r.evs, r.st).ok); assert.ok(!audit([r.evs[0], r.evs[0]], r.st).ok); assert.ok(!audit(r.evs.slice(1), r.st).ok); });
test('5000 случайни действия: двете сметки винаги съвпадат и няма двойна кутия', () => {
  let s = 3; const rnd = (n) => (s = (s * 48271) % 2147483647) % n; const r = run(); r.put({ t: 'list', products: L });
  const truth = new Set(); let man = 0;
  for (let i = 0; i < 5000; i++) {
    const k = rnd(10), sn = 'N' + rnd(900), g = rnd(2) ? A : B;
    if (k < 7) { r.scan(pack(g, sn)); truth.add(g + sn); }
    else if (k === 7) { const q = 1 + rnd(5); r.put({ t: 'manual', pid: g, qty: q, zone: 'Склад' }); man += q; }
    else if (k === 8) { const e = r.st.entries.findLast((x) => !x.off); if (e) { r.put({ t: 'undo', ref: e.n }); e.kind === 'manual' ? (man -= e.qty) : truth.delete(e.gtin + e.serial); } }
    else r.put({ t: 'zone', zone: rnd(2) ? 'Склад' : 'Отпред' });
  }
  const a = audit(r.evs, r.st); assert.deepEqual(a.errs, []); assert.equal(a.total, truth.size + man);
  assert.deepEqual([...totals(replay(JSON.parse(JSON.stringify(r.evs))))].map(([k, v]) => [k, v.qty]), [...totals(r.st)].map(([k, v]) => [k, v.qty]));
});
test('камера: задържан код не се брои пак; баркод до квадратен код не се брои', () => {
  const g = new Gate(), P = readCode({ text: pack(A, '1') }), E = readCode({ text: A.slice(1), fmt: 'EAN13' }), F = readCode({ text: B.slice(1), fmt: 'EAN13' });
  let n = 0; for (let t = 0; t < 5000; t += 100) n += g.frame(t % 300 ? [P] : [P, E], t).length; assert.equal(n, 1);
  assert.equal(g.frame([P], 8000).length, 1); // показана отново → ядрото я отбелязва като повторна
  const h = new Gate(); n = 0; for (let t = 0; t < 3000; t += 100) n += h.frame([E], t).length; for (let t = 3000; t < 9000; t += 100) n += h.frame([], t).length; for (let t = 9000; t < 9900; t += 100) n += h.frame([E], t).length; assert.equal(n, 1);
  for (let t = 10000; t < 11000; t += 100) n += h.frame([F], t).length; for (let t = 12000; t < 13000; t += 100) n += h.frame([E], t).length; assert.equal(n, 3);
  const q = new Gate(); n = 0; q.frame([E], 0); q.frame([E], 100); n += q.frame([P], 200).length; for (let t = 300; t < 1300; t += 100) n += q.frame([P, E], t).length; assert.equal(n, 1); // първо видян баркод, после квадратен → една кутия
});
test('отчет: еднакви числа с екрана', async () => {
  const r = run(); r.put({ t: 'list', products: L }); r.scan(pack(A, '1')); r.scan(pack(B, '1')); r.put({ t: 'manual', pid: B, qty: 1, zone: 'Склад' });
  const g = await readXlsx(writeXlsx(report(r.st, T, { start: 0, now: 0 })).buffer);
  assert.deepEqual(g[0].grid.slice(6).map((x) => x.slice(2, 6)), [['По програма', 'Преброени', 'Разлика', 'Статус'], ['12', '1', '-11', 'Липсва'], ['2', '2', '0', 'Съвпада']]); assert.equal(g[2].grid.length, 4);
});
