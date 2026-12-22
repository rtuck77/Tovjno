// Сърцето на броенето. Дневник от събития → състояние → проблеми. Чисти функции, без DOM.
// Нищо не се трие и не се презаписва: всяка поправка е ново събитие.
import { expState, expText, shortGtin } from './gs1.js';
import { round } from './list.js';

export const ZONES = ['Склад', 'Отпред'];
export const fresh = () => ({ list: null, idx: new Map(), links: new Map(), names: new Map(), entries: [], seen: new Map(), dups: new Map(), resolved: new Map(), packG: new Set(), done: null, zone: ZONES[0] });

/* ---------- Събития ---------- */
// list{products} · scan{kind,gtin,serial,batch,exp,key,unsure,zone} · manual{pid,qty,zone} · undo{ref}
// dup{key} · link{gtin,pid} · name{gtin,name} · resolve{id} · zone{zone} · done
export function apply(st, ev) {
  switch (ev.t) {
    case 'list': st.list = ev.products; st.idx = new Map(ev.products.filter((p) => p.gtin).map((p) => [p.gtin, p])); break;
    case 'zone': st.zone = ev.zone; break;
    case 'scan': {
      const e = { ...ev, qty: 1 };
      st.entries.push(e);
      if (ev.kind === 'pack') { st.seen.set(ev.key, e); st.packG.add(ev.gtin); }
      break;
    }
    case 'manual': st.entries.push({ ...ev, kind: 'manual' }); break;
    case 'undo': { const e = st.entries.find((x) => x.n === ev.ref); if (e && !e.off) { e.off = true; if (e.kind === 'pack') st.seen.delete(e.key); } break; }
    case 'dup': st.dups.set(ev.key, (st.dups.get(ev.key) ?? 0) + 1); break;
    case 'link': st.links.set(ev.gtin, ev.pid); break;
    case 'name': st.names.set(ev.gtin, ev.name); break;
    case 'resolve': st.resolved.set(ev.id, ev); break;
    case 'done': st.done = ev; return st;
  }
  if (!['resolve', 'zone'].includes(ev.t)) st.done = null; // промяна след „Готово“ отваря броенето отново
  return st;
}
export const replay = (evs) => evs.reduce(apply, fresh());

export const pidOf = (st, e) => e.pid ?? st.links.get(e.gtin) ?? st.idx.get(e.gtin)?.pid ?? 'g:' + e.gtin;
export function nameOf(st, pid) {
  const p = st.list?.find((x) => x.pid === pid);
  if (p) return p.name;
  const g = pid.replace(/^g:/, '');
  return st.names.get(g) ?? `Код ${shortGtin(g)}`;
}
const live = (st) => st.entries.filter((e) => !e.off);

/* ---------- Решение за един прочетен код ---------- */
// code: резултатът от readCode; from: 'camera' | 'key'. Връща какво да стане, без да променя нищо.
export function decide(st, code) {
  if (code.kind === 'bad') return { act: 'reject', why: code.why };
  if (code.kind === 'pack') return st.seen.has(code.key) ? { act: 'dup', prev: st.seen.get(code.key) } : { act: 'count' };
  // Обикновен баркод върху опаковка, която има и квадратен код: иначе една кутия ще се преброи два пъти.
  if (st.packG.has(code.gtin) && live(st).some((e) => e.kind === 'pack' && e.gtin === code.gtin)) return { act: 'reject', why: 'usedm' };
  return { act: 'count' };
}

/* ---------- Сборове ---------- */
export function totals(st) {
  const m = new Map();
  for (const e of live(st)) {
    const pid = pidOf(st, e), t = m.get(pid) ?? { pid, qty: 0, zones: {}, pack: 0, plain: 0, manual: 0 };
    t.qty = round(t.qty + e.qty); t.zones[e.zone] = round((t.zones[e.zone] ?? 0) + e.qty); t[e.kind] += 1; t.last = e;
    m.set(pid, t);
  }
  return m;
}
export function productView(st, pid) {
  const t = totals(st).get(pid), p = st.list?.find((x) => x.pid === pid) ?? null;
  return { pid, name: nameOf(st, pid), got: t?.qty ?? 0, exp: p ? p.qty : null, inList: !!p, zones: t?.zones ?? {}, want: p?.zones ?? null };
}

// Втора, независима сметка направо от записаните събития. Трябва да даде същия резултат като totals().
export function audit(evs, st) {
  const off = new Set(evs.filter((e) => e.t === 'undo').map((e) => e.ref)), keys = new Set(), errs = [];
  let packs = 0, other = 0, n = 0;
  for (const e of evs) {
    if (e.n !== ++n) errs.push(`липсва запис № ${n}`), (n = e.n);
    if (off.has(e.n)) continue;
    if (e.t === 'manual') other = round(other + e.qty);
    if (e.t === 'scan') { if (e.kind === 'pack') { if (keys.has(e.key)) errs.push(`кутия ${e.serial ?? e.key} е броена два пъти`); keys.add(e.key); packs++; } else other = round(other + 1); }
  }
  const all = round([...totals(st).values()].reduce((s, t) => s + t.qty, 0)), zs = round([...totals(st).values()].reduce((s, t) => s + Object.values(t.zones).reduce((a, b) => a + b, 0), 0));
  if (round(packs + other) !== all) errs.push(`двете сметки се разминават: ${round(packs + other)} и ${all}`);
  if (zs !== all) errs.push('сборът по зони не излиза');
  for (const t of totals(st).values()) if (t.qty < 0) errs.push(`отрицателен брой: ${nameOf(st, t.pid)}`);
  return { ok: !errs.length, errs, total: all, packs };
}

/* ---------- Проблеми ---------- */
// Номерът на проблема съдържа числата в него: ако броят се промени, старото потвърждение не важи.
export function issues(st, today) {
  const out = [], T = totals(st), add = (type, sev, pid, key, d) => { const id = [type, pid, key].join('|'); out.push({ id, type, sev, pid, name: nameOf(st, pid), ...d, resolved: st.resolved.has(id) }); };
  for (const p of st.list ?? []) {
    const t = T.get(p.pid), got = t?.qty ?? 0, z = zoneText(p, t);
    if (p.qty == null) { add('noqty', 1, p.pid, got, { title: 'Няма количество в списъка', text: `Преброени ${got}` }); continue; }
    const d = round(got - p.qty), k = `${got}/${p.qty}`;
    if (p.qty < 0) add('neg', 2, p.pid, k, { title: `В програмата е ${p.qty}`, text: `Преброени ${got}. Отрицателна наличност е грешка в програмата.`, diff: d });
    else if (!t && p.qty > 0) add('none', 1, p.pid, k, { title: 'Не е броен', text: `По програма ${p.qty}`, diff: d });
    else if (d < 0) add('short', 1, p.pid, k, { title: `Липсва ${-d}`, text: z || `Преброени ${got} от ${p.qty}`, diff: d, where: worst(p, t) });
    else if (d > 0) add('over', 1, p.pid, k, { title: `Излишък ${d}`, text: z || `Преброени ${got}, по програма ${p.qty}`, diff: d });
    else if (p.zones && zoneOff(p, t)) add('zone', 1, p.pid, k + z, { title: 'Разместени', text: `Общият брой съвпада. ${z}` });
  }
  const ex = new Map(), odd = new Map();
  for (const e of live(st)) {
    if (e.kind === 'manual') continue;
    const pid = pidOf(st, e);
    if (st.list && pid.startsWith('g:')) odd.set(pid, (odd.get(pid) ?? 0) + 1);
    if (e.exp === undefined || (e.kind === 'plain' && !e.exp && !e.unsure?.includes('exp'))) continue;
    const s = expState(e.exp, today);
    if (s === 'ok') continue;
    const k = [pid, s, e.batch ?? '', e.exp ?? ''].join('|'), x = ex.get(k) ?? { pid, s, batch: e.batch, exp: e.exp, n: 0, zones: new Set(), keys: [] };
    x.n++; x.zones.add(e.zone); x.keys.push(e.serial); ex.set(k, x);
  }
  for (const [pid, n] of odd) add('unknown', 1, pid, n, { title: 'Не е в списъка', text: `${n === 1 ? '1 опаковка' : n + ' опаковки'}. Свържи я с продукт или я остави като излишък.`, diff: n });
  for (const x of ex.values()) {
    const tail = `${x.n === 1 ? '1 кутия' : x.n + ' кутии'} · ${[...x.zones].join(', ')}`, b = x.batch ? `Партида ${x.batch} · ` : '';
    if (x.s === 'expired') add('expired', 2, x.pid, `${x.batch}/${x.exp}/${x.n}`, { title: 'Изтекъл срок', text: `${b}Срок ${expText(x.exp)} · ${tail}` });
    else if (x.s === 'soon') add('soon', 1, x.pid, `${x.batch}/${x.exp}/${x.n}`, { title: 'Изтича скоро', text: `${b}Срок ${expText(x.exp)} · До 3 месеца · ${tail}` });
    else add('noexp', 1, x.pid, `${x.batch}/${x.n}`, { title: 'Срокът не се чете', text: `Виж датата на кутията. ${tail}` });
  }
  for (const [pid, t] of T) if (t.pack && t.plain) add('mixed', 2, pid, `${t.pack}/${t.plain}`, { title: 'Броено с два кода', text: `${t.pack} с квадратен код и ${t.plain} с обикновен баркод. Може да има двойно броене.` });
  for (const [key, n] of st.dups) { const e = st.seen.get(key); if (e) add('dup', 2, pidOf(st, e), key, { title: 'Вече сканирана кутия', text: `Сериен № ${e.serial ?? 'неясен'} · Не е добавена повторно.` + (n > 1 ? ` · ${n} пъти` : '') }); }
  const ord = ['expired', 'mixed', 'neg', 'short', 'over', 'unknown', 'zone', 'noqty', 'noexp', 'soon', 'dup', 'none'];
  return out.sort((a, b) => ord.indexOf(a.type) - ord.indexOf(b.type) || a.name.localeCompare(b.name, 'bg'));
}
const zoneNames = (p, t) => [...new Set([...Object.keys(p.zones ?? {}), ...Object.keys(t?.zones ?? {})])];
const zoneOff = (p, t) => zoneNames(p, t).some((z) => round((t?.zones[z] ?? 0) - (p.zones[z] ?? 0)) !== 0);
const zoneText = (p, t) => (p.zones ? zoneNames(p, t).map((z) => `${z} ${t?.zones[z] ?? 0} от ${p.zones[z] ?? 0}`) : Object.entries(t?.zones ?? {}).filter(([, n]) => n).map(([z, n]) => `${z} ${n}`)).join(' · ');
const worst = (p, t) => { if (!p.zones) return null; const a = zoneNames(p, t).map((z) => [z, (t?.zones[z] ?? 0) - (p.zones[z] ?? 0)]).sort((x, y) => x[1] - y[1])[0]; return a && a[1] < 0 ? a[0] : null; };

export function summary(st, today) {
  const T = totals(st), all = issues(st, today), open = all.filter((i) => !i.resolved);
  const ok = (st.list ?? []).filter((p) => p.qty != null && p.qty >= 0 && round((T.get(p.pid)?.qty ?? 0) - p.qty) === 0).length;
  return { ok, open, all, products: T.size, listed: st.list?.length ?? 0, touched: (st.list ?? []).filter((p) => T.has(p.pid)).length, packs: round([...T.values()].reduce((s, t) => s + t.qty, 0)) };
}

/* ---------- Отчет ---------- */
const when = (ms) => { const d = new Date(ms), p = (n) => String(n).padStart(2, '0'); return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`; };
export function report(st, today, meta) {
  const S = summary(st, today), T = totals(st), final = !S.open.length, b = (v) => ({ v, s: 1 }), stat = { '-1': ['Липсва', 3], 0: ['Съвпада', 4], 1: ['Излишък', 3] };
  const rows = [];
  for (const p of st.list ?? []) {
    const t = T.get(p.pid), got = t?.qty ?? 0, d = p.qty == null ? null : round(got - p.qty), s = p.qty == null ? ['Няма количество', 3] : p.qty < 0 ? ['Грешка в програмата', 2] : !t && p.qty > 0 ? ['Не е броен', 3] : stat[Math.sign(d)];
    rows.push([p.name, p.gtin ? shortGtin(p.gtin) : '', p.qty, got, d, { v: s[0], s: s[1] }]);
  }
  for (const [pid, t] of T) if (!st.list?.some((p) => p.pid === pid)) rows.push([nameOf(st, pid), shortGtin(pid.replace(/^g:/, '')), null, t.qty, st.list ? t.qty : null, { v: st.list ? 'Не е в списъка' : 'Преброен', s: st.list ? 3 : 0 }]);
  const kind = { pack: 'Квадратен код', plain: 'Баркод', manual: 'Ръчно' };
  return [
    { name: 'Сверка', widths: [46, 17, 14, 14, 11, 20], rows: [
      [{ v: final ? 'Инвентаризация: краен отчет' : 'Инвентаризация: междинен отчет', s: 5 }],
      [`Начало ${when(meta.start)} · Отчет ${when(meta.now)}`],
      [`Съвпадат ${S.ok} · За проверка ${S.open.length} · Преброени опаковки ${S.packs}`],
      meta.warn ? [{ v: 'ВНИМАНИЕ: ' + meta.warn, s: 2 }] : [], ['Преброил: ______________________   Подпис: ______________'], [],
      ['Продукт', 'Баркод', 'По програма', 'Преброени', 'Разлика', 'Статус'].map(b), ...rows] },
    { name: 'За проверка', freeze: 1, widths: [46, 26, 70, 16], rows: [['Продукт', 'Проблем', 'Подробности', 'Решение'].map(b), ...S.all.map((i) => [i.name, { v: i.title, s: i.sev === 2 ? 2 : 3 }, i.text, i.resolved ? { v: 'Потвърдено', s: 4 } : { v: 'Нерешено', s: 2 }])] },
    { name: 'Опаковки', freeze: 1, widths: [46, 17, 20, 14, 24, 14, 15, 10, 18], rows: [['Продукт', 'Баркод', 'Партида', 'Срок', 'Сериен №', 'Зона', 'Начин', 'Брой', 'Час'].map(b), ...st.entries.map((e) => [nameOf(st, pidOf(st, e)), e.gtin ? shortGtin(e.gtin) : '', e.batch ?? '', e.exp ? expText(e.exp) : '', e.serial ?? '', e.zone, kind[e.kind] + (e.off ? ' (отменено)' : ''), e.off ? 0 : e.qty, when(e.at)])] },
  ];
}

/* ---------- Камерата вижда един код много пъти ---------- */
// Решава кога „видян“ код е ново показване. Време в милисекунди се подава отвън, за да се тества.
export class Gate {
  constructor({ away = 1500, wait = 450, hits = 2 } = {}) { Object.assign(this, { away, wait, hits }); this.reset(); }
  reset() { this.last = new Map(); this.pend = new Map(); this.plainLast = null; }
  // codes: резултати от readCode за един кадър → кои да се обработят сега
  frame(codes, now) {
    const out = [], packs = codes.filter((c) => c.kind === 'pack');
    for (const c of packs) {
      const t = this.last.get(c.key);
      this.last.set(c.key, now);
      this.dmAt = now; this.pend.clear();
      if (t == null || now - t > this.away) { out.push(c); this.plainLast = null; }
    }
    if (packs.length) return out;
    for (const c of codes) {
      const k = c.kind === 'bad' ? 'bad:' + c.why : c.gtin, p = this.pend.get(k);
      if (this.dmAt != null && now - this.dmAt < 1200) continue; // до квадратния код често има и обикновен баркод
      if (c.kind === 'bad') { // лошо четене се съобщава чак ако се задържи
        if (!p || now - p.at > 700) this.pend.set(k, { n: 1, first: now, at: now }); else { p.n++; p.at = now; if (p.n >= 6 && now - (this.badAt ?? -1e9) > 4000) { this.badAt = now; out.push(c); this.pend.delete(k); } }
        continue;
      }
      // Обикновеният баркод няма сериен номер: същият код два пъти подред не се брои сам, пита се човекът.
      if (this.plainLast === k) continue;
      if (!p || now - p.at > 700) { this.pend.set(k, { n: 1, first: now, at: now }); continue; }
      p.n++; p.at = now;
      if (p.n >= this.hits && now - p.first >= this.wait) { this.pend.delete(k); this.plainLast = k; out.push(c); }
    }
    for (const [k, p] of this.pend) if (now - p.at > 1500) this.pend.delete(k);
    return out;
  }
}
