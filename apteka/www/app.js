import { readCode, WHY, iso, expText, expState, gtin14, shortGtin } from './gs1.js';
import { readFile, guessCols, buildList, num, round } from './list.js';
import { fresh, apply, replay, decide, pidOf, nameOf, productView, totals, audit, issues, summary, report, Gate, ZONES } from './core.js';
import { writeXlsx } from './xlsx.js';
import { Camera } from './camera.js';
import * as db from './store.js';
import { BUILD, VERSION } from './build.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ic = (n) => `<svg viewBox="0 0 24 24"><use href="#i-${n}"/></svg>`;
const fmt = (n) => String(n).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, (m, _, at, s) => (s.includes(',') && at > s.indexOf(',') ? '' : '\u00a0'));
const today = () => iso(new Date());
const plural = (n, a, b) => `${fmt(n)} ${n === 1 ? a : b}`;

let ses = null, st = fresh(), n = 0, last = null, broken = '', cur = null, lastRead = null;

/* ================= Запис: първо на диска, после на екрана ================= */
let chain = Promise.resolve();
const queue = (f) => (chain = chain.then(f).catch((e) => { console.error(e); flash('err', 'Не се записа. Това действие НЕ е отчетено. ' + (e.message ?? '')); beep(false); }));
async function put(e) {
  const ev = { n: n + 1, at: Date.now(), ...e };
  last = await db.append(ses.id, ev, last);
  n++; apply(st, ev);
  return ev;
}
const act = (...evs) => queue(async () => { for (const e of evs) await put(e); render(); });
async function openSession(s) {
  const r = await db.load(s.id);
  ses = s; st = replay(r.evs); n = r.evs.at(-1)?.n ?? 0; last = r.last; cur = null; lastRead = null; gate.reset();
  const a = audit(r.evs, st);
  broken = r.bad ? `Запис № ${r.bad} е променен извън програмата.` : a.ok ? '' : a.errs[0];
  const e = st.entries.findLast((x) => !x.off); if (e) cur = pidOf(st, e);
}

/* ================= Звук и съобщения ================= */
let ac;
const wake = () => { try { ac ??= new AudioContext(); ac.resume(); } catch { /* без звук */ } };
function beep(ok) {
  navigator.vibrate?.(ok ? 40 : [90, 60, 90]);
  if (!ac) return;
  for (const [f, t] of ok ? [[1200, 0]] : [[300, 0], [240, 0.17]]) { const o = ac.createOscillator(), g = ac.createGain(), at = ac.currentTime + t; o.frequency.value = f; g.gain.setValueAtTime(0.25, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.13); o.connect(g).connect(ac.destination); o.start(at); o.stop(at + 0.14); }
}
let ft;
function flash(kind, text, ms = kind === 'ok' ? 1400 : 4500) {
  const f = $('flash'); f.className = 'flash on ' + kind; f.innerHTML = ic(kind === 'ok' ? 'okc' : 'warn') + `<span>${esc(text)}</span>`;
  $('cam').classList.toggle('ok', kind === 'ok'); $('cam').classList.toggle('bad', kind !== 'ok');
  clearTimeout(ft); ft = setTimeout(() => { f.className = 'flash'; $('cam').classList.remove('ok', 'bad'); }, ms);
}

/* ================= Един прочетен код ================= */
const handle = (code, from) => queue(async () => {
  const d = decide(st, code);
  if (d.act === 'reject') { flash('err', d.why === 'usedm' ? 'Тази опаковка има и квадратен код. Сканирай него, за да не се преброи два пъти.' : WHY[d.why]); beep(false); return; }
  if (d.act === 'dup') {
    const again = st.entries.findLast((x) => !x.off) === d.prev; // още държим същата кутия
    if (!again) await put({ t: 'dup', key: code.key });
    cur = pidOf(st, d.prev); lastRead = d.prev; flash('warn', 'Вече сканирана кутия. Не е добавена повторно.'); beep(false); render(); return;
  }
  const { kind, gtin, serial, batch, exp, key, unsure } = code;
  const e = await put({ t: 'scan', kind, gtin, serial, batch, exp, key, unsure, zone: st.zone, from });
  cur = pidOf(st, e); lastRead = e;
  const x = kind === 'pack' || exp ? expState(exp, today()) : 'ok';
  if (x === 'expired') { flash('err', 'Сканирано. ИЗТЕКЪЛ СРОК ' + expText(exp)); beep(false); }
  else if (st.list && cur.startsWith('g:')) { flash('warn', 'Сканирано. Не е в списъка.'); beep(false); }
  else { flash('ok', 'Сканирано'); beep(true); }
  render();
});

/* ================= Камера и външен скенер ================= */
const gate = new Gate();
const cam = new Camera($('video'), (codes) => { if (!$('dlg').open) for (const c of gate.frame(codes.map((x) => readCode({ ...x, from: 'camera' })), performance.now())) handle(c, 'camera'); }, camState);
let camWanted = true;
const CT = { denied: 'Няма разрешение за камерата. Разреши я от настройките на устройството или ползвай скенер.', none: 'Няма камера. Ползвай скенера на устройството или „Въведи ръчно“.', busy: 'Камерата е заета от друга програма.', lost: 'Камерата спря.', fail: 'Камерата не се включи.', decoder: 'Разчитането на кодове не се зареди.', user: 'Скенерът е готов. Насочи го към кода и натисни бутона му.' };
function camState(s, more) {
  $('cam').classList.toggle('off', s !== 'on');
  if (s !== 'on') { $('camtxt').querySelector('p').textContent = CT[s] ?? ''; if (more) console.warn(s, more); if (s === 'decoder') cam.stop(); return; }
  $('torch').hidden = !cam.caps.torch; $('zoom').hidden = !(cam.caps.zoom?.max >= 2); $('torch').classList.remove('lit'); $('zoom').classList.remove('lit');
}
function camSync() {
  const on = screen === 'scan' && camWanted && !document.hidden;
  if (on) cam.start(); else cam.stop();
}
document.addEventListener('visibilitychange', camSync);
$('camoff').onclick = () => { camWanted = false; cam.stop(); camState('user'); focusW(); };
$('camon').onclick = () => { wake(); camWanted = true; $('camtxt').querySelector('p').textContent = 'Включва се…'; cam.start(); };
$('torch').onclick = async (e) => { try { await cam.setTorch(!cam.torch); e.currentTarget?.classList.toggle('lit', cam.torch); $('torch').classList.toggle('lit', cam.torch); } catch { $('torch').hidden = true; } };
$('zoom').onclick = async () => { try { await cam.setZoom(cam.zoom === 2 ? 1 : 2); $('zoom').classList.toggle('lit', cam.zoom === 2); } catch { $('zoom').hidden = true; } };

// Скенерите на Zebra, Honeywell и др. „пишат“ кода като клавиатура, накрая с Enter.
// Клавишите се хващат от целия екран; скрито поле се ползва само в режим „скенер“, за тези, които пращат готов текст.
const W = $('wedge'); let wt, bt, buf = '', at = 0, noField = true;
try { noField = localStorage.getItem('pole') !== '1'; } catch { /* по подразбиране без поле */ }
const QUIET = 600; // без Enter чакаме тишина, за да не приемем половин код
const field = (e) => e && /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && e !== W;
const focusW = () => { if (screen === 'scan' && !camWanted && !noField && !$('dlg').open && !field(document.activeElement)) W.focus({ preventScroll: true }); };
function scanned(text) {
  if (text.trim().length < 6) return;
  if (screen !== 'scan' || $('dlg').open) { beep(false); return; }
  if (camWanted) { camWanted = false; cam.stop(); camState('user'); focusW(); }
  handle(readCode({ text, from: 'key' }), 'key');
}
const fromField = () => { clearTimeout(wt); const t = W.value; W.value = ''; scanned(t); };
const fromKeys = () => { clearTimeout(bt); const t = buf; buf = ''; scanned(t); };
// Тишина без Enter: ако дотук кодът не е цял, чакаме още малко остатъка му.
const quiet = (get, done, set) => () => (readCode({ text: get(), from: 'key' }).kind === 'bad' ? set(setTimeout(done, 2500)) : done());
W.addEventListener('input', () => { clearTimeout(wt); wt = setTimeout(quiet(() => W.value, fromField, (t) => (wt = t)), QUIET); });
document.addEventListener('keydown', (e) => {
  if (field(e.target)) return;
  const inW = e.target === W, end = e.key === 'Enter' || e.key === 'Tab', gs = e.ctrlKey && (e.key === ']' || e.code === 'BracketRight');
  if (end && inW) { e.preventDefault(); return fromField(); }
  if (end) { if (buf.length < 6) { buf = ''; return; } e.preventDefault(); e.stopPropagation(); return fromKeys(); } // Enter от скенера да не натисне бутон
  if (gs) { e.preventDefault(); if (inW) W.value += '\x1d'; else buf += '\x1d'; return; }
  if (inW || e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.timeStamp - at > 3000) buf = '';
  at = e.timeStamp; buf += e.key; if (e.key === ' ') e.preventDefault();
  clearTimeout(bt); bt = setTimeout(quiet(() => buf, fromKeys, (t) => (bt = t)), QUIET);
}, true);
// Някои скенери пращат готов текст, а не клавиши. За тях има поле, включва се от човека, защото може да извади екранната клавиатура.
$('field').onclick = () => { noField = !noField; try { localStorage.setItem('pole', noField ? '0' : '1'); } catch { /* само за сега */ } if (noField) W.blur(); $('field').textContent = noField ? 'Скенерът не пише?' : 'Изключи полето за скенер'; focusW(); };
if (!noField) $('field').textContent = 'Изключи полето за скенер';
document.addEventListener('pointerup', () => setTimeout(() => { if (screen === 'scan' && document.activeElement?.tagName === 'BUTTON' && !$('dlg').open) document.activeElement.blur(); focusW(); }, 60));

/* ================= Екрани ================= */
let screen = 'home';
const go = (s) => { if (location.hash === '#' + s) show(); else location.hash = s; };
function show() {
  const s = location.hash.slice(1); screen = ['scan', 'check', 'result', 'help'].includes(s) ? s : 'home';
  if (!ses && !['home', 'help'].includes(screen)) return go('home');
  if ($('dlg').open) $('dlg').close();
  document.querySelectorAll('.screen').forEach((x) => x.classList.toggle('on', x.id === screen));
  document.body.classList.toggle('h', screen === 'home');
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.go === screen));
  render(); camSync(); setTimeout(focusW, 60);
}
addEventListener('hashchange', show);
document.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => { wake(); if (b.dataset.go === 'scan' && !ses) return start(); go(b.dataset.go); }));
async function start() { wake(); if (!ses) await openSession(await db.create()); go('scan'); }
$('go').onclick = start;
$('fresh').onclick = () => ask('Ново броене', `<p>Сегашното броене остава в „Предишни броения“. Новото започва от нула и без списък.</p>`, [['Започни ново', async () => { await chain; await openSession(await db.create()); go('scan'); }]]);

function render() {
  ({ home: rHome, scan: rScan, check: rCheck, result: rResult, help: () => {} })[screen]();
  if (screen !== 'home' && ses) { const o = summary(st, today()).open.filter((i) => i.type !== 'none' || st.done).length; $('badge').textContent = o || ''; }
}
async function rHome() {
  const has = st.entries.length || st.list, S = ses && summary(st, today());
  $('go').querySelector('span').textContent = has ? 'Продължи' : 'Започни броене'; $('fresh').hidden = !has;
  $('cur').textContent = has ? `Започнато ${new Date(ses.start).toLocaleDateString('bg-BG')} · ${plural(S.packs, 'опаковка', 'опаковки')} · За проверка ${S.open.length}` : '';
  $('old').hidden = (await db.sessions()).filter((s) => s.id !== ses?.id).length === 0;
}
function rScan() {
  const S = summary(st, today()), zs = [...new Set([...ZONES, ...(st.list ?? []).flatMap((p) => Object.keys(p.zones ?? {})), st.zone])];
  $('load').hidden = !!(st.list && st.entries.length); // след първото сканиране списъкът не може да се смени по погрешка
  $('load').lastChild.textContent = st.list ? 'Смени списъка' : 'Зареди списък';
  $('prog').textContent = st.list ? `${fmt(S.touched)} от ${plural(S.listed, 'продукт', 'продукта')}` : '';
  $('zone').innerHTML = zs.map((z) => `<option${z === st.zone ? ' selected' : ''}>${esc(z)}</option>`).join('') + '<option value="+">Друга зона…</option>';
  const c = $('clock'), bad = broken || (today() < BUILD ? 'Часовникът на устройството е назад. Сроковете няма да са верни.' : ''); c.hidden = !bad; c.textContent = bad;
  const box = $('info');
  if (!cur) { box.className = 'info empty'; box.innerHTML = `<p>${st.list ? 'Покажи квадратния код на първата кутия.' : 'Покажи квадратния код на кутията. Ако имаш списък от програмата, зареди го сега.'}</p>`; return; }
  const v = productView(st, cur), e = lastRead && !lastRead.off && pidOf(st, lastRead) === cur ? lastRead : null, d = v.exp == null ? null : round(v.got - v.exp);
  const chip = !v.inList ? (st.list ? `<span class="chip a">${ic('q')}Не е в списъка</span>` : '') : d == null ? `<span class="chip a">${ic('q')}Без количество в списъка</span>` : d === 0 ? `<span class="chip">${ic('okc')}Съвпада</span>` : d < 0 ? `<span class="chip a">${ic('box')}Остават: ${fmt(-d)}</span>` : `<span class="chip r">${ic('warn')}Над списъка: ${fmt(d)}</span>`;
  const x = e && (e.kind === 'pack' || e.exp) ? expState(e.exp, today()) : 'ok', lastE = st.entries.findLast((q) => !q.off);
  box.className = 'info';
  box.innerHTML = `<div><div class="pn">${esc(v.name)}</div><div class="pm">${e?.kind === 'pack' || e?.exp ? `<span>Партида <b>${esc(e.batch ?? '–')}</b></span><span>Срок <b>${esc(expText(e.exp))}</b></span>${e.kind === 'pack' ? `<span>Сериен № <b>${esc(e.serial ?? '–')}</b></span>` : ''}` : e?.kind === 'plain' ? '<span>Обикновен баркод: виж срока на кутията.</span>' : ''}</div>
<div class="pe">${v.exp != null ? `<span>По програма: ${fmt(v.exp)}</span>` : ''}${chip}${x === 'expired' ? `<span class="chip r">${ic('cal')}Изтекъл</span>` : x === 'soon' ? `<span class="chip a">${ic('cal')}Изтича скоро</span>` : ''}${lastE ? `<button class="mini" id="undo">${ic('undo')}Отмени последното</button>` : ''}</div></div>
<div class="cnt">Преброени<b class="${String(v.got).length > 3 ? 'l' : ''}">${fmt(v.got)}</b>${e?.kind === 'plain' ? '<button class="line" id="plus">+1</button>' : ''}</div>`;
  if ($('undo')) $('undo').onclick = () => queue(async () => { await put({ t: 'undo', ref: lastE.n }); lastRead = null; const p = st.entries.findLast((q) => !q.off); cur = p ? pidOf(st, p) : null; gate.reset(); flash('warn', `Отменено: ${nameOf(st, pidOf(st, lastE))}, ${fmt(lastE.qty)}`, 2500); render(); });
  if ($('plus')) $('plus').onclick = () => queue(async () => { await put({ t: 'scan', kind: 'plain', gtin: e.gtin, batch: e.batch, exp: e.exp, unsure: [], zone: st.zone, from: 'tap' }); beep(true); render(); });
}
$('zone').onchange = (e) => { if (e.target.value !== '+') return act({ t: 'zone', zone: e.target.value }); render(); ask('Нова зона', '<input id="zn" maxlength="30" placeholder="Например: Хладилник">', [['Добави', () => { const z = $('zn').value.trim(); if (!z) return false; act({ t: 'zone', zone: z }); }]]); };

/* ---------- За проверка ---------- */
const ICO = { short: 'box', none: 'box', over: 'box', zone: 'pin', soon: 'cal', expired: 'cal', noexp: 'cal', dup: 'dup', mixed: 'dup', unknown: 'q', noqty: 'q', neg: 'warn' };
const card = (i) => `<div class="card ${i.sev === 2 ? 'r' : ''} ${i.resolved ? 'done' : ''}"><i>${ic(i.resolved ? 'okc' : ICO[i.type])}</i><div><h4>${esc(i.title)}</h4><p class="who">${esc(i.name)}</p>${i.where ? `<p>Провери първо: ${esc(i.where)}.</p>` : ''}<p>${esc(i.text)}</p></div>${i.resolved ? '' : `<button class="line big" data-i="${esc(i.id)}">Провери${ic('right')}</button>`}</div>`;
let more = 60;
function rCheck() {
  const S = summary(st, today()), box = $('issues'), none = S.open.filter((i) => i.type === 'none'), rest = S.open.filter((i) => i.type !== 'none'), done = S.all.filter((i) => i.resolved);
  if (!S.all.length) { box.innerHTML = `<div class="none">${ic('okc')}<p>${st.entries.length ? 'Няма нищо за проверка.' : 'Още няма сканирани кутии.'}</p></div>`; return; }
  const bulk = [['soon', 'Изтичат скоро', 'Видях всички'], ['dup', 'Повторно сканирани', 'Видях всички']].map(([t, , b]) => [t, b, rest.filter((i) => i.type === t).length]).filter((x) => x[2] > 2);
  box.innerHTML = rest.slice(0, more).map(card).join('') + (rest.length > more ? `<button class="line big" id="more">Покажи още ${rest.length - more}</button>` : '')
    + bulk.map(([t, b, c]) => `<div class="gh"><span>${t === 'soon' ? 'Изтичат скоро' : 'Повторно сканирани'}: ${c}</span><button class="line" data-bulk="${t}">${b}</button></div>`).join('')
    + (none.length ? `<div class="gh"><span>Не са броени: ${none.length}</span></div>` + none.slice(0, more).map(card).join('') + (none.length > more ? `<button class="line big" id="more2">Покажи още ${none.length - more}</button>` : '') : '')
    + (done.length ? `<div class="gh"><span>Потвърдени: ${done.length}</span></div>` + done.slice(0, 40).map(card).join('') : '');
  box.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => fix(S.all.find((i) => i.id === b.dataset.i))));
  box.querySelectorAll('[data-bulk]').forEach((b) => (b.onclick = () => act(...rest.filter((i) => i.type === b.dataset.bulk).map((i) => ({ t: 'resolve', id: i.id })))));
  for (const k of ['more', 'more2']) if ($(k)) $(k).onclick = () => { more += 200; rCheck(); };
}
const confirmI = (i, label) => [label, () => act({ t: 'resolve', id: i.id })];
function fix(i) {
  const rescan = ['Сканирай още', () => { if (i.where) act({ t: 'zone', zone: i.where }); cur = i.pid; lastRead = null; go('scan'); }], count = ['Въведи брой', () => { counter(i.pid); return false; }];
  const head = `<p><b>${esc(i.name)}</b></p><p class="s">${esc(i.text)}</p>`, plain = () => st.entries.filter((e) => !e.off && e.kind === 'plain' && pidOf(st, e) === i.pid);
  const A = {
    short: () => ask(i.title, head, [rescan, count, confirmI(i, 'Проверих, наистина липсва')]),
    none: () => ask(i.title, head, [rescan, count, confirmI(i, 'Проверих, няма го')]),
    over: () => ask(i.title, head, [rescan, count, confirmI(i, 'Проверих, броят е верен')]),
    zone: () => ask(i.title, head, [rescan, count, confirmI(i, 'Проверих, така са')]),
    noqty: () => ask(i.title, head, [count, confirmI(i, 'Видях')]), neg: () => ask(i.title, head, [count, confirmI(i, 'Видях, ще се оправи в програмата')]),
    expired: () => ask(i.title, head, [confirmI(i, 'Отделих я от продажба')]), soon: () => ask(i.title, head, [confirmI(i, 'Видях')]),
    noexp: () => ask(i.title, head, [confirmI(i, 'Проверих датата, в срок е')]), dup: () => ask(i.title, head + '<p>Ако са две различни кутии с един и същ сериен номер, отдели ги и питай доставчика.</p>', [confirmI(i, 'Видях, същата кутия е')]),
    mixed: () => ask(i.title, head + `<p>Ако броените с обикновен баркод са същите кутии, махни ги.</p>`, [[`Махни ${plural(plain().length, 'обикновен', 'обикновени')}`, () => act(...plain().map((e) => ({ t: 'undo', ref: e.n })))], confirmI(i, 'Различни кутии са, остави ги')]),
    unknown: () => link(i),
  };
  A[i.type]();
}
function link(i) {
  const g = i.pid.slice(2);
  ask('Не е в списъка', `<p>Баркод <b>${esc(shortGtin(g))}</b> · ${esc(i.text)}</p><input id="q" placeholder="Търси продукт от списъка"><div class="pick" id="pk"></div><p class="s">Ако го няма в списъка, напиши името:</p><input id="nm" maxlength="120" value="${esc(st.names.get(g) ?? '')}" placeholder="Име от кутията">`,
    [['Остави като излишък', () => { const v = $('nm').value.trim(); if (!v) { $('nm').focus(); return false; } act({ t: 'name', gtin: g, name: v }, { t: 'resolve', id: i.id }); }]]);
  picker(st.list, (p) => ask('Свързване', `<p>Баркод <b>${esc(shortGtin(g))}</b> е:</p><p><b>${esc(p.name)}</b></p>${p.gtin ? `<p class="s">В списъка този продукт има друг баркод: ${esc(shortGtin(p.gtin))}. Увери се, че силата и броят в опаковката са същите.</p>` : ''}`, [['Да, свържи ги', () => act({ t: 'link', gtin: g, pid: p.pid })]]));
}
function picker(list, onPick, extra) {
  const q = $('q'), pk = $('pk'), f = () => {
    const w = q.value.toLowerCase().trim().split(/\s+/).filter(Boolean), r = (w.length ? list.filter((p) => { const s = (p.name + ' ' + (p.gtin ?? '')).toLowerCase(); return w.every((x) => s.includes(x)); }) : list).slice(0, 40);
    pk.innerHTML = r.map((p, i) => `<button data-k="${i}"><span>${esc(p.name)}</span><small>${p.qty == null ? '' : 'по програма ' + fmt(p.qty)}</small></button>`).join('') + (extra?.(q.value.trim(), r) ?? '');
    pk.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => onPick(r[+b.dataset.k])));
    pk.querySelectorAll('[data-g]').forEach((b) => (b.onclick = () => onPick({ pid: 'g:' + b.dataset.g })));
  };
  q.oninput = f; f();
}

/* ---------- Въведи ръчно ---------- */
$('manual').onclick = () => {
  const T = [...totals(st).values()].filter((t) => t.pid.startsWith('g:')).map((t) => ({ pid: t.pid, name: nameOf(st, t.pid), gtin: t.pid.slice(2), qty: null })), L = [...(st.list ?? []), ...T], c = cur && L.find((p) => p.pid === cur);
  ask('Въведи ръчно', `<input id="q" placeholder="Име или цифрите под баркода"><div class="pick" id="pk"></div>`, []);
  picker(c ? [c, ...L.filter((p) => p !== c)] : L, (p) => { const g = p.pid.startsWith('g:') ? p.pid.slice(2) : null, pid = g ? st.links.get(g) ?? st.idx.get(g)?.pid ?? p.pid : p.pid; counter(pid); }, (q, r) => {
    const g = gtin14(q); if (g && g[0] === '0' && !r.some((p) => p.gtin === g)) return `<button data-g="${g}"><span>Нов продукт с баркод ${esc(shortGtin(g))}</span></button>`;
    return /^\d{8,14}$/.test(q) && !g ? '<p class="s">Някоя цифра е грешна: контролната цифра не излиза.</p>' : !r.length ? '<p class="s">Няма такъв продукт. Напиши цифрите под баркода.</p>' : '';
  });
  $('q').focus();
};
function counter(pid) {
  const v = productView(st, pid), have = v.zones[st.zone] ?? 0, g = pid.startsWith('g:') ? pid.slice(2) : null, z = st.zone;
  ask(v.name, `<p>Колко опаковки има общо в зона <b>${esc(z)}</b>?</p><div class="step"><button id="m">−</button><input id="v" inputmode="decimal" value="${String(have).replace('.', ',')}"><button id="p">+</button></div><p class="s">Дотук в ${esc(z)}: ${fmt(have)}${v.exp != null ? ` · Общо ${fmt(v.got)} от ${fmt(v.exp)}` : ''}</p>${g && !st.names.has(g) ? '<input id="nm" maxlength="120" placeholder="Име от кутията (по желание)">' : ''}<p class="err" id="ve" hidden></p>`,
    [['Запиши', () => {
      const x = num($('v').value), er = (t) => { $('ve').hidden = false; $('ve').textContent = t; return false; };
      if (x == null || x < 0) return er('Въведи число, например 12.');
      const d = round(x - have), nm = $('nm')?.value.trim(), evs = [];
      if (d && Math.abs(d) >= 50 && !$('ve').dataset.ok) { $('ve').dataset.ok = 1; return er(`Промяната е голяма: ${d > 0 ? '+' : ''}${fmt(d)}. Ако е вярно, натисни „Запиши“ пак.`); }
      if (nm) evs.push({ t: 'name', gtin: g, name: nm });
      if (d) evs.push({ t: 'manual', pid, qty: d, zone: z, ...(g ? { gtin: g } : {}) });
      cur = pid; lastRead = null; act(...evs);
    }]]);
  const s = (k) => { $('v').value = String(Math.max(0, round((num($('v').value) ?? 0) + k))).replace('.', ','); };
  $('m').onclick = () => s(-1); $('p').onclick = () => s(1); $('v').onfocus = (e) => e.target.select();
}

/* ---------- Готово: втора сметка от диска ---------- */
$('ready').onclick = () => queue(async () => {
  if (!st.entries.some((e) => !e.off)) return flash('warn', 'Още няма преброени кутии.');
  const r = await db.load(ses.id), again = replay(r.evs), a = audit(r.evs, again), b = audit(r.evs, st);
  const eq = JSON.stringify([...totals(again)].map(([k, t]) => [k, t.qty]).sort()) === JSON.stringify([...totals(st)].map(([k, t]) => [k, t.qty]).sort());
  broken = r.bad ? `Запис № ${r.bad} е променен извън програмата.` : !a.ok ? a.errs[0] : !b.ok ? b.errs[0] : !eq ? 'Екранът и записът се разминават.' : '';
  if (broken) { flash('err', broken); beep(false); render(); return; }
  await put({ t: 'done', total: a.total });
  go(summary(st, today()).open.length ? 'check' : 'result');
});

/* ---------- Резултат и отчет ---------- */
function rResult() {
  const S = summary(st, today()), o = S.open.length, any = st.entries.length > 0;
  $('res').innerHTML = `${broken ? `<p class="err">${esc(broken)} Не разчитай на този отчет.</p>` : ''}<div class="two sq"><div><span>${ic('okc')}${st.list ? 'Съвпадат' : 'Продукти'}</span><b>${fmt(st.list ? S.ok : S.products)}</b></div>${o ? `<button class="a" id="toc"><span>${ic('warn')}За проверка</span><b>${fmt(o)}</b></button>` : `<div><span>${ic('okc')}За проверка</span><b>0</b></div>`}</div>
<div class="rep">${ic('file')}<div><b>${o ? 'Междинен отчет' : 'Краен отчет'}</b><p>${plural(S.packs, 'преброена опаковка', 'преброени опаковки')}. ${o ? `Включва и ${plural(o, 'нерешен случай', 'нерешени случая')}.` : 'Няма нерешени случаи.'}</p></div></div>
<button class="solid big" id="save" ${any ? '' : 'disabled'}>${ic('save')}Запази отчет</button>`;
  if ($('toc')) $('toc').onclick = () => go('check');
  $('save').onclick = save;
}
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
async function save() {
  await chain;
  const S = summary(st, today()), d = new Date(), name = `Inventarizacia ${iso(d)} ${String(d.getHours()).padStart(2, '0')}-${String(d.getMinutes()).padStart(2, '0')}${S.open.length ? ' mezhdinen' : ''}.xlsx`;
  const u = writeXlsx(report(st, today(), { start: ses.start, now: Date.now(), warn: broken || (today() < BUILD ? 'часовникът на устройството е грешен, сроковете не са сигурни' : '') })), P = window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins;
  if (!P) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([u], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = name; a.click(); return; }
  const data = b64(u); let where = '';
  try { await P.Filesystem.writeFile({ path: 'Barzo broene/' + name, data, directory: 'DOCUMENTS', recursive: true }); const t = await P.Filesystem.stat({ path: 'Barzo broene/' + name, directory: 'DOCUMENTS' }); if (t.size === u.length) where = 'Документи → Barzo broene'; } catch (e) { console.warn(e); }
  const share = async () => { try { const w = await P.Filesystem.writeFile({ path: name, data, directory: 'CACHE' }); await P.Share.share({ title: name, files: [w.uri] }); } catch (e) { if (!/cancel/i.test(e.message)) ask('Не се сподели', `<p>${esc(e.message)}</p>`, []); } };
  if (!where) return share();
  ask('Отчетът е запазен', `<p>Файл: <b>${esc(name)}</b></p><p>Папка: <b>${where}</b></p><p class="s">Отваря се с Excel.</p>`, [['Сподели', share]]);
}

/* ---------- Списък ---------- */
$('load').onclick = () => $('file').click();
$('file').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { const sh = await readFile(await new Response(f).arrayBuffer(), f.name); if (!sh.length || !sh.some((s) => s.grid.length)) throw new Error('Файлът е празен.'); preview(sh, sh.reduce((b, s, i) => (s.grid.length > sh[b].grid.length ? i : b), 0)); }
  catch (x) { ask('Списъкът не се отвори', `<p>${esc(x.message)}</p>`, []); }
};
function preview(sh, k, over) {
  const grid = sh[k].grid, g = guessCols(grid); if (over) g.cols = over;
  const ok = g.cols.name >= 0 && g.cols.qty >= 0, l = ok ? buildList(grid, g) : null, noc = l ? l.products.filter((p) => !p.gtin).length : 0;
  const sel = (key, t, opt) => `<label>${t}<select data-c="${key}">${opt ? '<option value="-1">няма</option>' : '<option value="-1">избери…</option>'}${g.heads.map((h, i) => `<option value="${i}"${g.cols[key] === i ? ' selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`;
  ask('Провери списъка', `${sh.length > 1 ? `<label>Лист<select id="sh">${sh.map((s, i) => `<option value="${i}"${i === k ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}
<div class="cols">${sel('name', 'Продукт')}${sel('code', 'Баркод', 1)}${sel('qty', 'Количество')}${sel('zone', 'Зона', 1)}</div>
${l ? `<p><b>${plural(l.products.length, 'продукт', 'продукта')}, общо ${fmt(l.total)}.</b> Сравни сбора с програмата.</p><div class="tbl"><table><tr><th>Продукт</th><th>Баркод</th><th>Брой</th></tr>${l.products.slice(0, 4).map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(shortGtin(p.gtin) ?? '–')}</td><td>${p.qty == null ? '?' : fmt(p.qty)}</td></tr>`).join('')}</table></div>${l.warn.length ? `<div class="wl"><b>Обърни внимание:</b><ul>${l.warn.map((w) => `<li>${esc(w.text)}${w.rows[0] ? `: ${w.rows.length} (ред ${w.rows.slice(0, 5).join(', ')}${w.rows.length > 5 ? '…' : ''})` : ''}</li>`).join('')}</ul></div>` : ''}${noc === l.products.length ? '<p class="err">Нито един продукт няма баркод. Всеки код ще трябва да се свързва на ръка.</p>' : ''}` : '<p class="s">Избери колоните за продукт и количество.</p>'}`,
    l?.products.length ? [['Използвай списъка', () => act({ t: 'list', products: l.products, file: { total: l.total } })]] : []);
  document.querySelectorAll('#db [data-c]').forEach((s) => (s.onchange = () => preview(sh, k, { ...g.cols, [s.dataset.c]: +s.value })));
  if ($('sh')) $('sh').onchange = (e) => preview(sh, +e.target.value);
}

/* ---------- Предишни броения ---------- */
$('old').onclick = async () => {
  const L = (await db.sessions()).filter((s) => s.id !== ses?.id);
  ask('Предишни броения', `<div class="pick">${L.map((s) => `<button data-s="${s.id}"><span>${new Date(s.start).toLocaleString('bg-BG', { dateStyle: 'medium', timeStyle: 'short' })}</span>${ic('right')}</button>`).join('')}</div>`, []);
  document.querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => { const s = L.find((x) => x.id === b.dataset.s);
    ask('Броене от ' + new Date(s.start).toLocaleDateString('bg-BG'), '<p>Отвори го, за да видиш резултата и да запазиш отчет. Изтриването е завинаги.</p>', [['Отвори', async () => { await chain; await openSession(s); go('result'); }], ['Изтрий завинаги', async () => { await db.remove(s.id); render(); }, 1]]); }));
};

/* ---------- Прозорец ---------- */
function ask(title, html, acts) {
  const d = $('dlg'); $('dt').textContent = title; $('db').innerHTML = html + (acts.length ? '<div class="acts"></div>' : '');
  acts.forEach(([t, f, danger], i) => { const b = document.createElement('button'); b.className = i ? 'line' : 'solid'; b.textContent = t; if (danger) b.style.cssText = 'color:var(--red);border-color:var(--red)'; b.onclick = async () => { const id = (d.dataset.k = String(Math.random())); if ((await f()) !== false && d.dataset.k === id) d.close(); }; $('db').lastElementChild.append(b); });
  d.dataset.k = String(Math.random());
  if (!d.open) d.showModal();
  $('db').scrollTop = 0;
}
$('dx').onclick = () => $('dlg').close();
$('dlg').addEventListener('close', () => setTimeout(focusW, 60));

/* ================= Старт ================= */
(async () => {
  $('ver').textContent = `Версия ${VERSION} · ${BUILD}`;
  try { await db.open(); const s = (await db.sessions())[0]; if (s) await openSession(s); }
  catch (e) { document.body.innerHTML = `<p class="err" style="margin:20px">Паметта на устройството не е достъпна. Броенето не може да се пази. ${esc(e.message)}</p>`; return; }
  show();
  window.__ready = true;
})();
