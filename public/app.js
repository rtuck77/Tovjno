import { PUBLIC_KEY_JWK, SPOT_CHECK_RATE, API_BASE } from './config.js';
import { verifyLicense } from './license.js';
import * as C from './capture.js';
import { initLabels } from './labels.js';
import { initRecon } from './recon.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
const msg = (t) => ($('st').textContent = t);
const online = () => navigator.onLine !== false;

// В APK-то файловете вече са вътре в приложението, затова service worker не е нужен.
if ('serviceWorker' in navigator && !window.Capacitor) navigator.serviceWorker.register('sw.js').catch(() => {});

/* ================= Лиценз ================= */
let license = '', licState = { ok: false }, readOnly = false;
function banner(t) { const b = $('banner'); b.textContent = t || ''; b.style.display = t ? 'block' : 'none'; }

async function checkLicense(lic) {
  if (!PUBLIC_KEY_JWK) return { ok: true, setup: true, data: { org: 'режим за настройка', exp: '—' } };
  const now = Date.now(), seen = ls.get('tochno.seen', 0);
  if (now + 864e5 < seen) return { ok: false, reason: 'clock' };
  ls.set('tochno.seen', Math.max(now, seen));
  return verifyLicense(lic, PUBLIC_KEY_JWK);
}

async function boot() {
  license = ls.get('tochno.lic', '');
  licState = await checkLicense(license);
  if (licState.setup) banner('Режим за настройка: няма зададен публичен ключ в config.js. Не давай тази версия на клиенти.');
  if (licState.ok && !licState.setup) {
    if (ls.get('tochno.revoked', '') === license) licState = { ok: false, reason: 'revoked', data: licState.data };
    else if (online()) fetch(API_BASE + '/api/license', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ license }) })
      .then((r) => r.json()).then((j) => { if (j.reason === 'revoked') { ls.set('tochno.revoked', license); location.reload(); } }).catch(() => {});
  }
  if (licState.reason === 'revoked') { readOnly = true; banner('Лицензът е спрян от доставчика. Описът се вижда и тегли, но нови записи не се правят.'); return start(); }
  if (licState.ok) return start();
  if (licState.reason === 'expired') { readOnly = true; banner(`Лицензът изтече на ${licState.data.exp}. Описът се вижда и тегли, но нови записи не се правят.`); return start(); }
  if (licState.reason === 'clock') { readOnly = true; banner('Часовникът на устройството е върнат назад. Оправи датата и часа.'); return start(); }
  $('gate').hidden = false;
}
$('licok').onclick = async () => {
  const v = $('lickey').value.trim(), r = await checkLicense(v);
  if (r.ok) { ls.set('tochno.lic', v); $('gate').hidden = true; license = v; licState = r; start(); }
  else $('licmsg').textContent = r.reason === 'expired' ? `Този ключ е изтекъл на ${r.data.exp}.` : 'Ключът не е валиден. Провери дали е копиран целият.';
};

/* ================= Режим на поверителност ================= */
const MODES = {
  local: { badge: 'Снимките са само тук', cam: 'Само на устройството', cloud: false },
  ask: { badge: 'AI: пита преди изпращане', cam: 'AI: пита преди изпращане', cloud: true },
  auto: { badge: 'AI: изпраща без питане', cam: 'AI: изпраща без питане', cloud: true },
};
// По подразбиране нищо не излиза от устройството; AI се включва съзнателно.
let mode = ls.get('tochno.mode', 'local');
if (!MODES[mode]) mode = 'local';
function showMode() {
  $('mode').value = mode;
  $('badge').textContent = MODES[mode].badge;
  $('badge').className = MODES[mode].cloud ? 'cloud' : '';
  $('cpriv').textContent = MODES[mode].cam;
  $('count').textContent = mode === 'local' ? 'AI е изключен' : 'Преброй с AI';
  canCount();
}
const modeCbs = [];
$('mode').onchange = () => { mode = $('mode').value; ls.set('tochno.mode', mode); showMode(); modeCbs.forEach((f) => f()); };

/* ================= Хранилище ================= */
let dbp = null;
const idb = () => (dbp ||= new Promise((res, rej) => {
  const r = indexedDB.open('tochno', 3);
  r.onupgradeneeded = () => { const d = r.result; ['counts', 'labels', 'lists'].forEach((n) => { if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' }); }); };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
}));
async function allLabels() { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction('labels').objectStore('labels').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function putLabel(r) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('labels', 'readwrite'); t.objectStore('labels').put(r); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function getList(id) { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction('lists').objectStore('lists').get(id); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); }); }
async function putList(r) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('lists', 'readwrite'); t.objectStore('lists').put(r); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
const recsCbs = [];
async function allRecs() { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction('counts').objectStore('counts').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function putRec(r) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction('counts', 'readwrite'); t.objectStore('counts').put(r); t.oncomplete = res; t.onerror = () => rej(t.error); }); }

/* ================= Снимка: състояние ================= */
const cv = $('cv'), cx = cv.getContext('2d');
let base = null;          // почистената снимка (след рамка и замазване)
let src = '';             // camera | gallery | demo
let qinfo = null, override = false, cropped = false, redactions = 0, autoCodes = 0;
let edit = null, snap = null, drag = null, sel = null;
let pts = [], undo = [], ai = null, conf = null, counted = false, busy = false, recs = [];
let tapMode = 'ok', lastShot = null; // pts: [x, y, 0 = потвърден | 1 = „?“ за проверка]
const nOk = () => pts.filter((p) => !p[2]).length, nQ = () => pts.filter((p) => p[2]).length;

const R = () => Math.max(11, Math.min(cv.width, cv.height) * 0.022);
function draw() {
  if (!base) return;
  cx.drawImage(base, 0, 0);
  const r = R();
  cx.font = `700 ${Math.round(r * 1.05)}px system-ui,sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
  let k = 0;
  pts.forEach((p) => {
    const x = p[0] * cv.width, y = p[1] * cv.height;
    cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.fillStyle = p[2] ? '#ffb020' : '#00a862'; cx.fill();
    cx.lineWidth = 2; cx.strokeStyle = '#fff'; cx.stroke(); cx.fillStyle = '#04140c'; cx.fillText(p[2] ? '?' : String(++k), x, y + 1);
  });
  const s = sel || drag;
  if (s) {
    const x = s.x * cv.width, y = s.y * cv.height, w = s.w * cv.width, h = s.h * cv.height;
    if (edit === 'crop') { cx.fillStyle = 'rgba(0,0,0,.55)'; cx.beginPath(); cx.rect(0, 0, cv.width, cv.height); cx.rect(x, y, w, h); cx.fill('evenodd'); }
    cx.setLineDash([Math.max(8, cv.width / 120), Math.max(6, cv.width / 160)]); cx.lineWidth = Math.max(3, cv.width / 300);
    cx.strokeStyle = edit === 'crop' ? '#00e08a' : '#ffb020'; cx.strokeRect(x, y, w, h); cx.setLineDash([]);
  }
  upd();
}
function upd() {
  const n = nOk(), q = nQ(), u = $('unit').value; $('num').textContent = n;
  $('conf').textContent = counted ? `${n} потвърдени${q ? ` · ${q} за проверка (не се броят)` : ''} · AI откри ${ai}, увереност ${Math.round((conf || 0) * 100)}%` : '';
  const e = $('exp').value === '' ? null : +$('exp').value, unconf = q > 0 || $('hid').value === 'yes';
  $('diff').textContent = (unconf ? 'Броят не е потвърден. ' : '') + (e == null ? 'Впиши очакваното, за да видиш разликата.' : n === e ? '✓ Съвпада с очакваното' : `Разлика ${n - e > 0 ? '+' : ''}${n - e} ${u} спрямо очакваните ${e}. Преброй реда втори път.`);
  $('undo').disabled = !undo.length;
}
['exp', 'unit', 'hid'].forEach((k) => $(k).addEventListener('input', upd));
$('unit').value = ls.get('tochno.unit', 'бр.'); $('unit').addEventListener('change', () => ls.set('tochno.unit', $('unit').value));

const usable = () => !!qinfo && (qinfo.ok || override);
function canCount() {
  $('count').disabled = !base || busy || readOnly || !online() || mode === 'local' || !!edit || !usable();
  $('save').disabled = !counted || !usable() || readOnly || !!edit;
}
addEventListener('online', canCount);
addEventListener('offline', () => { canCount(); msg('Няма интернет: AI броенето е спряно, ръчното работи.'); });

function showQuality() {
  const L = [];
  if (qinfo) {
    qinfo.issues.forEach((i) => L.push(`<li class="${i.block && !override ? 'block' : ''}">${esc(i.t)}</li>`));
    if (!qinfo.issues.length) L.push(`<li class="good">Качество: добро (острота ${qinfo.sharp}, ${qinfo.w}×${qinfo.h})</li>`);
    if (autoCodes) L.push(`<li class="good">Автоматично замазани кодове: ${autoCodes}</li>`);
    else if (!C.canAutoCodes()) L.push('<li>На това устройство кодовете не се търсят автоматично. Ако има QR код или етикет, замажи го с „Замажи част“.</li>');
    if (override && !qinfo.ok) L.push('<li class="block">Продължаваш въпреки проблема. Това се отбелязва в записа.</li>');
  }
  $('qual').innerHTML = L.join('');
  $('override').hidden = !qinfo || qinfo.ok || override;
}

async function setImage(canvas, from) {
  base = C.limit(canvas, 3000); src = from;
  cv.width = base.width; cv.height = base.height; cv.hidden = false; $('empty').hidden = true;
  pts = []; undo = []; counted = false; ai = null; conf = null; override = false; cropped = false; redactions = 0; autoCodes = 0;
  edit = null; sel = null; drag = null;
  $('res').hidden = true; $('tools').hidden = false; $('retake').hidden = false; $('tapbar').hidden = true;
  if (from === 'camera') lastShot = base;
  qinfo = C.quality(base);
  const codes = await C.findCodes(base);
  codes.forEach((r) => C.redact(base, r)); autoCodes = codes.length; redactions += codes.length;
  editButtons(); showQuality(); draw(); canCount();
  msg(qinfo.ok ? 'Огради зоната с „Рамка на зоната“, замажи излишното и преброй.' : 'Снимката не е годна. Снимай отново.');
}

function resetImage() {
  base = null; qinfo = null; pts = []; undo = []; ai = null; conf = null; counted = false; edit = null; sel = null;
  cv.hidden = true; $('empty').hidden = false; $('res').hidden = true; $('tools').hidden = true; $('retake').hidden = true; $('tapbar').hidden = true; $('qual').innerHTML = '';
  canCount();
}

/* ================= Камера ================= */
let cam = null, stopTilt = null, camTarget = null; // camTarget: кой раздел чака снимката
async function openCam(perm, target = null) {
  camTarget = target;
  if (readOnly) return;
  $('camv').hidden = false; $('tilt').textContent = 'Наклон: —'; $('tilt').className = '';
  $('czone').textContent = 'Зона: ' + ((camTarget ? $('lzone').value : $('loc').value).trim() || 'без име');
  const g = $('ghost'); g.hidden = $('ghostl').hidden = !lastShot;
  if (lastShot) { // ивица от предишния кадър за подравняване; не влиза в новата снимка
    const sw = Math.round(lastShot.width * 0.16); g.width = sw; g.height = lastShot.height;
    g.getContext('2d').drawImage(lastShot, lastShot.width - sw, 0, sw, lastShot.height, 0, 0, sw, lastShot.height);
  }
  $('shoot').disabled = true;
  try {
    cam = await C.openCamera($('vid'));
    $('torch').hidden = !cam.torch; $('torch').classList.remove('on');
    cam.onTrouble(() => { $('tilt').textContent = 'Камерата спря. Затвори и отвори отново.'; $('tilt').className = ''; $('shoot').disabled = true; });
    if (await cam.nextFrame(3000)) $('shoot').disabled = false; else $('tilt').textContent = 'Камерата не подава образ. Затвори и отвори отново.';
    stopTilt = await C.watchTilt((d) => {
      if (d == null) { $('tilt').textContent = 'Дръж телефона изправен'; return; }
      $('tilt').textContent = d <= C.Q.TILT_OK ? `Изправено ✓ ${d}°` : `Наклон ${d}°: изправи го`;
      $('tilt').className = d <= C.Q.TILT_OK ? 'ok' : '';
    }, perm);
  } catch (e) {
    closeCam();
    msg((e.name === 'NotAllowedError' ? 'Няма разрешение за камерата. Разреши я в настройките на браузъра.' : e.message) + ' Можеш да ползваш „От галерията“.');
  }
}
function closeCam() {
  camTarget = null; try { cam?.stop(); } catch (e) {} cam = null; stopTilt?.(); stopTilt = null; $('camv').hidden = true; }
// askTilt() трябва да е първото нещо след докосването, иначе iPhone отказва разрешението.
$('cam').onclick = () => openCam(C.askTilt(), null);
$('retake').onclick = () => { const p = C.askTilt(); resetImage(); openCam(p, null); };
$('camx').onclick = closeCam;
$('torch').onclick = async () => { const on = !$('torch').classList.contains('on'); if (await cam?.setTorch(on)) $('torch').classList.toggle('on', on); };
$('shoot').onclick = async () => {
  if (!cam) return;
  $('shoot').disabled = true;
  if (!cam.live || !(await cam.nextFrame(1500))) { $('tilt').textContent = 'Образът е застинал. Затвори камерата и я отвори отново.'; $('tilt').className = ''; return; }
  try { const b = await C.burst(cam, $('vid')); const t = camTarget; closeCam(); if (t) t(b.canvas); else await setImage(b.canvas, 'camera'); }
  catch (e) { msg('Снимката не стана: ' + (e.message || e)); }
  $('shoot').disabled = false;
};
document.addEventListener('visibilitychange', () => { if (document.hidden && cam) closeCam(); });

$('file').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const bmp = await createImageBitmap(f); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); await setImage(c, 'gallery'); }
  catch (x) { msg('Снимката не може да се отвори.'); }
};

$('demo').onclick = () => {
  const c = document.createElement('canvas'); c.width = 1200; c.height = 800; const g = c.getContext('2d');
  g.fillStyle = '#8d8a84'; g.fillRect(0, 0, 1200, 800); g.fillStyle = '#6f6b64'; g.fillRect(0, 640, 1200, 160);
  let n = 0; const rr = 46;
  for (let row = 0; row < 6; row++) {
    const k = row % 2 ? 8 : 9;
    for (let i = 0; i < k; i++) {
      if (row === 5 && i > 4) continue;
      const x = 210 + i * rr * 2 + (row % 2 ? rr : 0) + Math.sin(n * 7) * 3, y = 590 - row * rr * 1.74 + Math.cos(n * 5) * 3; n++;
      const gr = g.createRadialGradient(x - 8, y - 8, 4, x, y, rr);
      gr.addColorStop(0, '#3a3f45'); gr.addColorStop(0.62, '#22262b'); gr.addColorStop(0.7, '#c9ccd0'); gr.addColorStop(1, '#7c8188');
      g.beginPath(); g.arc(x, y, rr - 2, 0, 7); g.fillStyle = gr; g.fill();
    }
  }
  g.fillStyle = '#fff'; g.fillRect(1030, 60, 120, 120); g.fillStyle = '#111';
  for (let i = 0; i < 64; i++) if ((i * 7 + (i >> 3) * 3) % 5 < 2) g.fillRect(1040 + (i % 8) * 12.5, 70 + (i >> 3) * 12.5, 12, 12);
  if (!$('item').value) $('item').value = 'Тръба PVC Ø50';
  if (!$('loc').value) $('loc').value = 'Рафт B-12';
  if ($('exp').value === '') $('exp').value = 45;
  const big = document.createElement('canvas'); big.width = 1800; big.height = 1200; big.getContext('2d').drawImage(c, 0, 0, 1800, 1200);
  setImage(big, 'demo');
};

/* ================= Рамка и замазване ================= */
function editButtons() {
  const on = !!edit;
  $('tapply').hidden = !on; $('tcancel').hidden = !on;
  ['tcrop', 'tblur', 'tcodes'].forEach((k) => ($(k).hidden = on));
  $('tcodes').hidden = on || !C.canAutoCodes();
  $('tip').textContent = edit === 'crop' ? 'Огради с пръст само зоната, която се брои. Всичко извън нея се изрязва.'
    : edit === 'blur' ? 'Плъзни върху всеки код, етикет или лице. Мястото се запълва плътно и не може да се прочете.'
    : 'След броене избери какво прави докосването: ✓ потвърждава или добавя, ? отбелязва за проверка, ✕ маха. Маркерите „?“ не се броят.';
}
function enterEdit(k) {
  if (counted) { pts = []; counted = false; $('res').hidden = true; msg('Броенето е нулирано, защото снимката се променя.'); }
  edit = k; sel = null;
  const copy = document.createElement('canvas'); copy.width = base.width; copy.height = base.height; copy.getContext('2d').drawImage(base, 0, 0); snap = copy;
  editButtons(); canCount(); draw();
}
$('tcrop').onclick = () => enterEdit('crop');
$('tblur').onclick = () => enterEdit('blur');
$('tcodes').onclick = async () => { const c = await C.findCodes(base); c.forEach((r) => C.redact(base, r)); autoCodes += c.length; redactions += c.length; showQuality(); draw(); msg(c.length ? `Замазани кодове: ${c.length}.` : 'Не са намерени кодове. Ако виждаш такъв, замажи го ръчно.'); };
$('tcancel').onclick = () => { base = snap; cv.width = base.width; cv.height = base.height; edit = null; sel = null; editButtons(); canCount(); draw(); };
$('tapply').onclick = () => {
  if (edit === 'crop') {
    if (!sel || sel.w < 0.03 || sel.h < 0.03) { msg('Огради зоната с пръст.'); return; }
    base = C.crop(base, sel); cv.width = base.width; cv.height = base.height; cropped = true;
    qinfo = C.quality(base); // качеството се гледа отново върху изрязаното
  }
  edit = null; sel = null; snap = null; editButtons(); showQuality(); canCount(); draw();
  msg('Готово. Сега преброй.');
};

const pos = (e) => { const b = cv.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]; };
let down = null;
cv.addEventListener('pointerdown', (e) => { if (!base) return; down = pos(e); if (edit) { cv.setPointerCapture(e.pointerId); drag = { x: down[0], y: down[1], w: 0, h: 0 }; } });
cv.addEventListener('pointermove', (e) => {
  if (!edit || !down || !drag) return;
  const p = pos(e); drag = { x: Math.min(down[0], p[0]), y: Math.min(down[1], p[1]), w: Math.abs(p[0] - down[0]), h: Math.abs(p[1] - down[1]) }; draw();
});
cv.addEventListener('pointerup', (e) => {
  if (!down) return;
  const p = pos(e), moved = Math.hypot(p[0] - down[0], p[1] - down[1]) > 0.01;
  if (edit && drag) {
    if (edit === 'crop') sel = drag.w > 0.02 && drag.h > 0.02 ? drag : sel;
    if (edit === 'blur' && drag.w > 0.005 && drag.h > 0.005) { C.redact(base, drag); redactions++; }
    drag = null; draw();
  } else if (counted && !moved) {
    const r = R() * 1.3, i = pts.findIndex((q) => Math.hypot((q[0] - p[0]) * cv.width, (q[1] - p[1]) * cv.height) < r);
    if (tapMode === 'x' && i < 0) { down = null; return; }
    undo.push(pts.map((q) => q.slice()));
    if (tapMode === 'x') pts.splice(i, 1);
    else if (i >= 0) pts[i][2] = tapMode === 'q' ? 1 : 0;
    else pts.push([p[0], p[1], tapMode === 'q' ? 1 : 0]);
    draw();
  }
  down = null;
});
$('undo').onclick = () => { if (undo.length) { pts = undo.pop(); draw(); } };
const TM = { tmok: 'ok', tmq: 'q', tmx: 'x' };
Object.keys(TM).forEach((id) => ($(id).onclick = () => { tapMode = TM[id]; Object.keys(TM).forEach((j) => $(j).classList.toggle('on', j === id)); }));
$('override').onclick = () => { override = true; showQuality(); canCount(); msg('Продължаваш въпреки предупреждението. Отбелязано е в записа.'); };

/* ================= AI броене ================= */
const jpeg = (c, q = 0.86) => new Promise((r) => c.toBlob(r, 'image/jpeg', q));
const toB64 = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(b); });
function confirmSend(blob) {
  return new Promise((res) => {
    const u = URL.createObjectURL(blob); $('sendimg').src = u; $('send').showModal();
    const done = (v) => { $('send').close(); URL.revokeObjectURL(u); $('sendok').onclick = $('sendno').onclick = null; res(v); };
    $('sendok').onclick = () => done(true); $('sendno').onclick = () => done(false);
  });
}

$('count').onclick = async () => {
  if (!base || busy || readOnly || mode === 'local' || !usable()) return; // режим „Само устройството“: нищо не излиза
  if (window.Capacitor && !API_BASE) { msg('В това APK не е зададен адрес на сървъра, затова AI броенето не работи. Ръчното броене работи.'); return; }
  const send = C.limit(base, 1568), blob = await jpeg(send);
  if (mode === 'ask' && !(await confirmSend(blob))) { msg('Не е изпратено нищо.'); return; }
  busy = true; canCount();
  const t0 = Date.now(), tk = setInterval(() => msg(`Броя… ${Math.round((Date.now() - t0) / 1000)} с`), 1000); msg('Броя…');
  try {
    const resp = await fetch(API_BASE + '/api/count', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ license, item: $('item').value.trim(), image: await toB64(blob) }) });
    const r = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(r.error || `грешка ${resp.status}`);
    const P = (Array.isArray(r.points) ? r.points : []).map((p) => [+p.x, +p.y, p.u ? 1 : 0]).filter((p) => p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1);
    pts = P; undo = []; ai = P.length; conf = Math.max(0, Math.min(1, +r.confidence || 0)); counted = true;
    if (!$('item').value.trim() && r.item) $('item').value = String(r.item);
    $('res').hidden = false; $('tapbar').hidden = false; draw();
    const notes = [];
    if (nQ()) notes.push(`${nQ()} маркера са „?“: провери ги и ги потвърди или махни. Не се броят, докато не ги потвърдиш.`);
    if (C.objectsTooSmall(pts, base.width, base.height)) notes.push('Обектите са дребни на снимката: приближи се или снимай на части.');
    if (pts.length > 50) notes.push('Много обекти на една снимка: за по-голяма точност снимай на две части.');
    if (r.note) notes.push(String(r.note));
    msg(notes.length ? notes.join(' ') : 'Готово. Провери маркерите и поправи с докосване, ако трябва.');
  } catch (e) { msg('Неуспешно броене: ' + (e.message || e)); }
  clearInterval(tk); busy = false; canCount();
};

/* ================= Записи ================= */
async function sha(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''); }
const META = { 2: ['mode', 'src', 'q', 'ovr', 'crop', 'red', 'ph', 'kept'], 3: ['mode', 'src', 'q', 'ovr', 'crop', 'red', 'ph', 'kept', 'unit', 'unconf', 'pend'] };
const hin = (r) => [r.prev, r.id, r.t, r.client, r.item, r.loc, r.who, r.exp, r.ai, r.cnt, r.chk, r.thumb]
  .concat(META[r.v] ? [JSON.stringify(META[r.v].map((k) => r[k] ?? null))] : []).join('|');
function thumb() { const s = 480 / cv.width, c = document.createElement('canvas'); c.width = 480; c.height = Math.round(cv.height * s); c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.7); }

let pendingManual = null;
async function commit(chk, man) {
  if (readOnly) return;
  const last = [...recs].sort((a, b) => b.t - a.t)[0], isMan = man != null, has = !!base, kept = has && $('keep').value === 'keep';
  const r = {
    v: 3, id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t: Date.now(),
    client: $('cli').value.trim(), item: $('item').value.trim() || 'Без име', loc: $('loc').value.trim(), who: $('who').value.trim(),
    exp: $('exp').value === '' ? null : +$('exp').value, ai: isMan ? null : ai, cnt: isMan ? man : nOk(), conf: isMan ? null : conf,
    unit: $('unit').value, pend: isMan ? 0 : nQ(), unconf: $('hid').value === 'yes' || (!isMan && nQ() > 0),
    chk: chk == null ? null : chk, thumb: kept ? thumb() : '', prev: last ? last.h : 'НАЧАЛО',
    mode, src: has ? src : 'none', q: has && qinfo ? qinfo.issues.map((i) => i.k) : [], ovr: has && override, crop: has && cropped, red: has ? redactions : 0,
    ph: has ? await C.sha256(await jpeg(base, 0.92)) : null, kept,
  };
  r.h = await sha(hin(r));
  try { await putRec(r); recs.push(r); table(); } catch (e) { msg('Записът не мина: ' + (e.message || e)); return; }
  msg(has ? (kept ? 'Записано. Снимката е пазена като доказателство.' : 'Записано. Снимката е изтрита, остава само отпечатъкът ѝ.') : 'Записано.');
  $('exp').value = ''; $('mcnt').value = ''; $('hid').value = 'no';
  resetImage(); // следващият запис никога не наследява чужда снимка
  $('itemhint').textContent = '';
  if (isMan) { $('item').value = ''; $('item').focus(); }
}
function maybeCheck(man) { if (Math.random() < SPOT_CHECK_RATE) { pendingManual = man; $('man').value = ''; $('chk').showModal(); $('man').focus(); } else commit(null, man); }
$('save').onclick = () => { if (counted && usable()) maybeCheck(null); };
$('msave').onclick = () => {
  const v = $('mcnt').value;
  if (readOnly) return;
  if (v === '' || +v < 0) { msg('Впиши брой.'); return; }
  if (!$('item').value.trim()) { msg('Впиши артикул.'); $('item').focus(); return; }
  if (edit) { msg('Първо натисни „Приложи“ или „Отказ“.'); return; }
  commit(null, +v);
};
$('chkok').onclick = () => { const v = $('man').value; if (v === '') return; $('chk').close(); commit(+v, pendingManual); };
$('chkno').onclick = () => { $('chk').close(); commit(null, pendingManual); };

['cli', 'who'].forEach((k) => { $(k).value = ls.get('tochno.' + k, ''); $(k).addEventListener('change', () => ls.set('tochno.' + k, $(k).value)); });
const keepDefault = ls.get('tochno.keep', 'keep'); $('keep').value = keepDefault; $('keep').onchange = () => ls.set('tochno.keep', $('keep').value);

const view = () => { const f = $('flt').value; return f ? recs.filter((r) => (r.client || '') === f) : recs; };
$('flt').onchange = () => table();
const HEAD = ['Снимка', 'Артикул', 'Локация', 'Очаквано', 'Преброено', 'Разлика', 'Контрола', 'Служител', 'Час', 'Отпечатък'];
const photoWord = (r) => (!r.v ? (r.thumb ? 'пазена' : 'няма') : r.src === 'none' ? 'няма' : r.kept ? 'пазена' : 'изтрита');

function table() {
  const cl = [...new Set(recs.map((r) => r.client || '').filter(Boolean))].sort(), fv = $('flt').value;
  $('flt').innerHTML = '<option value="">Всички клиенти</option>' + cl.map((c) => `<option${c === fv ? ' selected' : ''}>${esc(c)}</option>`).join('');
  const rs = [...view()].sort((a, b) => b.t - a.t);
  $('rows').innerHTML = rs.length ? rs.map((r) => {
    const d = r.exp == null ? null : r.cnt - r.exp;
    const th = String(r.thumb || '').startsWith('data:image/jpeg') ? `<img alt="" src="${esc(r.thumb)}">` : `<small>${esc(photoWord(r))}</small>`;
    const cells = [th, esc(r.item), esc(r.loc), r.exp == null ? '—' : esc(r.exp), `<b>${esc(r.cnt)}</b> ${esc(r.unit || '')}${r.ai == null ? ' <small>(ръчно)</small>' : ''}${r.unconf ? ' <small class="bad">непотвърден</small>' : ''}`,
      `<span class="${d == null ? '' : d === 0 ? 'ok' : 'bad'}">${d == null ? '—' : d === 0 ? '✓' : (d > 0 ? '+' : '') + esc(d)}</span>`,
      r.chk == null ? '' : `ръчно ${esc(r.chk)}`, esc(r.who), esc(new Date(r.t).toLocaleString('bg-BG')), `<code>${esc(String(r.h).slice(0, 10))}</code>`];
    return '<tr>' + cells.map((c, i) => `<td data-l="${HEAD[i]}">${c}</td>`).join('') + '</tr>';
  }).join('') : '<tr><td colspan="10">Още няма записи.</td></tr>';
  const all = view(), ch = all.filter((r) => r.chk != null);
  if (ch.length) {
    const a = ch.reduce((s, r) => s + Math.max(0, 1 - Math.abs(r.cnt - r.chk) / Math.max(r.chk, 1)), 0) / ch.length;
    $('sAcc').textContent = (a * 100).toFixed(1) + '%';
    $('sAccL').textContent = `Доказана точност от ${ch.length} ${ch.length === 1 ? 'контролна проверка' : 'контролни проверки'}`;
  } else { $('sAcc').textContent = '—'; $('sAccL').textContent = 'Доказана точност: още няма контролни проверки'; }
  $('sN').textContent = all.length;
  const ex = all.filter((r) => r.exp != null);
  $('sM').textContent = ex.length ? Math.round(ex.filter((r) => r.cnt === r.exp).length / ex.length * 100) + '%' : '—';
  recsCbs.forEach((f) => f());
}

$('ver').onclick = async () => {
  const rs = [...recs].sort((a, b) => a.t - b.t), bad = [];
  for (const r of rs) if ((await sha(hin(r))) !== r.h) bad.push(r);
  const hs = new Set(rs.map((r) => r.h)), orphan = rs.filter((r) => r.prev !== 'НАЧАЛО' && !hs.has(r.prev));
  $('vr').textContent = !rs.length ? 'Няма записи за проверка.'
    : bad.length ? `⚠ ${bad.length} ${bad.length === 1 ? 'запис е променян' : 'записа са променяни'} след създаването си: ${bad.map((r) => r.item).join(', ')}`
    : orphan.length ? `⚠ Липсват записи във веригата преди: ${orphan.map((r) => r.item).join(', ')}`
    : `✓ Всички ${rs.length} записа са непокътнати.`;
  $('vr').className = bad.length || orphan.length ? 'bad' : 'ok';
};

const QW = { blur: 'размазана', part: 'размазана част', dark: 'тъмна', bright: 'преекспонирана', glare: 'отблясъци', lowres: 'ниска резолюция' };
const MW = { local: 'само устройството', ask: 'AI след маскиране', auto: 'AI без питане' };
function csvText(sep) {
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rs = [...view()].sort((a, b) => a.t - b.t);
  return [['№', 'Клиент / обект', 'Артикул', 'Локация', 'Очаквано', 'Преброено', 'Мярка', 'Статус', 'Начин', 'Разлика', 'Ръчна контрола', 'Служител', 'Дата и час', 'Снимка', 'Качество', 'Режим', 'Отпечатък на снимката', 'Отпечатък на записа'].map(q).join(sep),
    ...rs.map((r, i) => [i + 1, r.client, r.item, r.loc, r.exp ?? '', r.cnt, r.unit || 'бр.', r.unconf ? `непотвърден${r.pend ? ` (${r.pend} за проверка)` : ''}` : 'потвърден', r.ai == null ? 'ръчно' : 'AI + проверка', r.exp == null ? '' : r.cnt - r.exp, r.chk ?? '', r.who,
      new Date(r.t).toLocaleString('bg-BG'), photoWord(r), (r.q || []).map((k) => QW[k] || k).join(', ') + (r.ovr ? ' (продължено въпреки това)' : ''), MW[r.mode] || '', r.ph || '', r.h].map(q).join(sep))].join('\r\n');
}
$('csv').onclick = () => {
  const f = $('flt').value || 'vsichki';
  shareFile(new Blob(['\ufeff' + csvText(';')], { type: 'text/csv;charset=utf-8' }), `opis-${f.replace(/[^\p{L}\p{N}]+/gu, '-')}-${new Date().toISOString().slice(0, 10)}.csv`, 'Инвентаризационен опис');
};
// Сваляне на файл. В APK-то браузърното сваляне не работи: файлът се записва и се отваря „Сподели“ (имейл, Viber, Drive).
async function shareFile(b, name, title) {
  const P = window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins;
  if (P?.Filesystem && P?.Share) {
    try {
      const w = await P.Filesystem.writeFile({ path: name, data: await toB64(b), directory: 'CACHE' });
      await P.Share.share({ title, files: [w.uri] });
    } catch (e) { msg('Файлът не се сподели: ' + (e.message || e)); }
    return;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$('copy').onclick = async (e) => { try { await navigator.clipboard.writeText(csvText('\t')); e.target.textContent = 'Копирано'; } catch (x) { e.target.textContent = 'Не се копира'; } };

/* ================= Общо за AI заявките ================= */
async function api(path, body) {
  if (window.Capacitor && !API_BASE) throw new Error('В това APK не е зададен адрес на сървъра, затова AI не работи. Ръчната работа е налична.');
  if (!online()) throw new Error('Няма интернет.');
  const resp = await fetch(API_BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ license, ...body }) });
  const r = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(r.error || `грешка ${resp.status}`);
  return r;
}

/* ================= Раздели ================= */
function tab(k) {
  $('paneC').hidden = k !== 'c'; $('paneL').hidden = k !== 'l'; $('paneR').hidden = k !== 'r';
  $('tabc').classList.toggle('on', k === 'c'); $('tabl').classList.toggle('on', k === 'l'); $('tabr').classList.toggle('on', k === 'r');
  ls.set('tochno.tab', k);
}
$('tabc').onclick = () => tab('c'); $('tabl').onclick = () => tab('l'); $('tabr').onclick = () => tab('r');

/* ================= Старт ================= */
async function start() {
  $('main').hidden = false;
  if (licState.data) $('lic').textContent = `Лиценз: ${licState.data.org || ''} · до ${licState.data.exp}`;
  if (readOnly) ['save', 'msave', 'count', 'demo', 'cam'].forEach((k) => ($(k).disabled = true));
  showMode();
  tab(ls.get('tochno.tab', 'c'));
  initLabels({ $, esc, getMode: () => mode, onMode: (f) => modeCbs.push(f), confirmSend, jpeg, toB64, api, openCam, shareFile, putLabel, allLabels, readOnly: () => readOnly });
  initRecon({ $, esc, getMode: () => mode, onMode: (f) => modeCbs.push(f), onRecs: (f) => recsCbs.push(f), getRecs: () => recs, confirmSend, jpeg, toB64, api, openCam, shareFile, getList, putList });
  if (readOnly) ['lcam', 'lai', 'lsave', 'rcam'].forEach((k) => ($(k).disabled = true));
  try { recs = await allRecs(); } catch (e) { msg('Хранилището на устройството не е достъпно.'); recs = []; }
  table(); canCount();
}
boot();
