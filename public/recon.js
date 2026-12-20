// Раздел „Сверка“: очакван списък (от компютъра или от хартия) срещу преброеното в „Броене“.
import * as C from './capture.js';
import { norm, parseTable, reconcile, STATUS, bestRow } from './match.js';

const COL = { ok: '#00a862', short: '#d93025', over: '#c98500', missing: '#d93025', extra: '#c98500' };
const SIGN = { ok: '✓', short: '−', over: '+', missing: '✕', extra: '?' };

export function initRecon(D) {
  const { $, esc } = D;
  let list = null;
  const rmsg = (t) => ($('rst').textContent = t);
  const listId = () => 'list:' + (norm($('cli').value) || 'без-клиент');
  const blank = () => ({ id: listId(), client: $('cli').value.trim(), title: '', type: 'inv', t: Date.now(), rows: [], links: {} });

  async function load() {
    list = (await D.getList(listId()).catch(() => null)) || blank();
    $('rtitle').value = list.title || ''; $('rtype').value = list.type || 'inv';
    renderList(); renderRecon(); datalist();
  }
  // Записва веднага: приложението може да бъде затворено секунда след промяната.
  function save() { list.t = Date.now(); D.putList(list).catch((e) => rmsg('Списъкът не се запази: ' + e.message)); }

  /* ---------- Списъкът ---------- */
  function renderList() {
    $('rcount').textContent = list.rows.length ? `${list.rows.length} реда` : 'празен';
    $('rlist').innerHTML = list.rows.map((r, i) => {
      const weak = r.conf != null && r.conf < 0.5 || /\?/.test(r.name);
      return `<tr class="${weak ? 'weak' : ''}"><td data-l="Артикул"><input data-k="name" data-i="${i}" value="${esc(r.name)}" aria-label="Артикул ${i + 1}"></td>
        <td data-l="Код"><input data-k="code" data-i="${i}" value="${esc(r.code)}" aria-label="Код ${i + 1}"></td>
        <td data-l="Очаквано"><input data-k="qty" data-i="${i}" type="number" inputmode="decimal" value="${r.qty ?? ''}" aria-label="Очаквано ${i + 1}"></td>
        <td data-l="Мярка"><input data-k="unit" data-i="${i}" value="${esc(r.unit)}" aria-label="Мярка ${i + 1}"></td>
        <td data-l=""><button data-del="${i}" aria-label="Изтрий ред ${i + 1}">✕</button></td></tr>`;
    }).join('') || '<tr><td colspan="5">Зареди списък от файл, постави от Excel или снимай документ.</td></tr>';
    $('rlist').querySelectorAll('input').forEach((inp) => (inp.onchange = () => {
      const r = list.rows[+inp.dataset.i], k = inp.dataset.k;
      r[k] = k === 'qty' ? (inp.value === '' ? null : +inp.value) : inp.value.trim();
      if (k === 'name') r.conf = 1;
      save(); renderRecon(); datalist(); inp.closest('tr').classList.remove('weak');
    }));
    $('rlist').querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => {
      const i = +b.dataset.del; list.rows.splice(i, 1);
      const nl = {}; Object.entries(list.links).forEach(([k, v]) => { k = +k; if (k < i) nl[k] = v; else if (k > i) nl[k - 1] = v; }); list.links = nl;
      save(); renderList(); renderRecon(); datalist();
    }));
  }
  function addRows(rows, source) {
    const before = list.rows.length;
    rows.forEach((r) => list.rows.push({ name: r.name, code: r.code || '', qty: r.qty ?? null, unit: r.unit || '', conf: r.conf ?? 1, src: source }));
    save(); renderList(); renderRecon(); datalist();
    const weak = rows.filter((r) => r.conf != null && r.conf < 0.5).length;
    rmsg(`Добавени ${list.rows.length - before} реда${weak ? `. ${weak} се четат трудно (оцветени): провери ги` : ''}.`);
  }

  $('rtitle').onchange = () => { list.title = $('rtitle').value.trim(); save(); };
  $('rtype').onchange = () => { list.type = $('rtype').value; save(); };
  $('radd').onclick = () => { list.rows.push({ name: '', code: '', qty: null, unit: '', conf: 1, src: 'ръчно' }); renderList(); $('rlist').querySelector(`input[data-i="${list.rows.length - 1}"]`)?.focus(); };
  $('rclear').onclick = () => { if (!list.rows.length) return; if (!$('rclear').dataset.sure) { $('rclear').dataset.sure = '1'; $('rclear').textContent = 'Натисни пак, за да изчистиш'; setTimeout(() => { delete $('rclear').dataset.sure; $('rclear').textContent = 'Изчисти списъка'; }, 3000); return; } delete $('rclear').dataset.sure; $('rclear').textContent = 'Изчисти списъка'; list.rows = []; list.links = {}; save(); renderList(); renderRecon(); datalist(); };

  // От компютъра: файл CSV/TXT
  $('rfile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    if (/\.xlsx?$/i.test(f.name)) { rmsg('Файлове .xlsx не се четат директно. В Excel: „Запиши като“ → CSV, или маркирай клетките, копирай ги и натисни „Постави от Excel“.'); return; }
    const buf = await f.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('\uFFFD')) text = new TextDecoder('windows-1251').decode(buf); // стар Excel/Windows на кирилица
    const r = parseTable(text);
    if (!r.rows.length) { rmsg('Не открих редове в този файл. ' + r.warnings.join(' ')); return; }
    addRows(r.rows, 'файл'); if (r.warnings.length) rmsg($('rst').textContent + ' ' + r.warnings.join(' '));
  };
  // От компютъра: копирано от Excel
  $('rpaste').onclick = () => { $('rpastebox').hidden = !$('rpastebox').hidden; if (!$('rpastebox').hidden) $('rpastetext').focus(); };
  $('rpasteok').onclick = () => {
    const r = parseTable($('rpastetext').value);
    if (!r.rows.length) { rmsg('Не открих редове. Копирай в Excel колоните с артикул и количество и ги постави тук.'); return; }
    addRows(r.rows, 'Excel'); $('rpastetext').value = ''; $('rpastebox').hidden = true;
  };
  // От хартия: снимка на документ, разчетена от AI
  async function readDoc(canvas) {
    const q = C.quality(canvas);
    if (!q.ok) { rmsg('Снимката е размазана и текстът няма да се прочете. Снимай отново, отблизо и на светлина.'); return; }
    if (D.getMode() === 'local') { rmsg('AI е изключен (режим „Само устройството“): въведи редовете ръчно с „Добави ред“.'); return; }
    const blob = await D.jpeg(C.limit(canvas, 2200), 0.9);
    if (D.getMode() === 'ask' && !(await D.confirmSend(blob))) { rmsg('Не е изпратено нищо.'); return; }
    const t0 = Date.now(), tk = setInterval(() => rmsg(`Чета документа… ${Math.round((Date.now() - t0) / 1000)} с`), 1000);
    try {
      const r = await D.api('/api/list', { image: await D.toB64(blob) });
      if (!list.title && r.title) { list.title = r.title; $('rtitle').value = r.title; }
      addRows(r.rows, 'снимка');
      if (r.note) rmsg($('rst').textContent + ' ' + r.note);
    } catch (e) { rmsg('Неуспешно: ' + (e.message || e)); }
    clearInterval(tk);
  }
  $('rcam').onclick = () => D.openCam(C.askTilt(), readDoc);
  $('rdoc').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const b = await createImageBitmap(f); const c = document.createElement('canvas'); c.width = b.width; c.height = b.height; c.getContext('2d').drawImage(b, 0, 0); readDoc(c); }
    catch (x) { rmsg('Снимката не може да се отвори.'); }
  };
  function modeUi() { $('rcam').textContent = D.getMode() === 'local' ? 'Снимай документ (AI е изключен)' : 'Снимай документ'; }

  /* ---------- Сверката ---------- */
  function counted() { const c = $('cli').value.trim(); return D.getRecs().filter((r) => (r.client || '') === c); }
  function renderRecon() {
    if (!list) return;
    const recs = counted();
    if (!list.rows.length && !recs.length) { $('rrows').innerHTML = '<tr><td colspan="6">Още няма списък и преброени артикули за този клиент.</td></tr>'; $('rsum').textContent = ''; return; }
    const { rows, counted: got } = reconcile(list.rows, recs, list.links);
    const n = { ok: 0, short: 0, over: 0, missing: 0, extra: 0 }; rows.forEach((r) => n[r.status]++);
    $('rsum').innerHTML = `<span style="color:${COL.ok}">✓ ${n.ok} съвпадат</span><span style="color:${COL.short}">− ${n.short} липса</span><span style="color:${COL.over}">+ ${n.over} излишък</span><span style="color:${COL.missing}">✕ ${n.missing} не са броени</span><span style="color:${COL.extra}">? ${n.extra} не са в списъка</span>`;
    const only = $('rfilter').value === 'diff';
    const opts = (sel) => `<option value="">— няма —</option>` + got.map((g) => `<option value="${esc(g.key)}"${g.key === sel ? ' selected' : ''}>${esc(g.item)} (${g.cnt})</option>`).join('');
    $('rrows').innerHTML = rows.filter((r) => !only || r.status !== 'ok').map((r) => {
      const weak = r.i != null && r.key && !r.manual && r.score < 0.8;
      const d = r.diff == null ? '—' : r.diff > 0 ? '+' + r.diff : String(r.diff);
      return `<tr><td data-l="По списъка">${r.i == null ? '<small>—</small>' : esc(r.name)}${r.code ? ` <small>${esc(r.code)}</small>` : ''}</td>
        <td data-l="Очаквано">${r.exp ?? '—'} ${esc(r.unit)}</td><td data-l="Преброено">${r.got ?? '—'}${r.unconf ? ' <small class="bad">непотвърден</small>' : ''}</td>
        <td data-l="Разлика"><b style="color:${COL[r.status]}">${d}</b></td>
        <td data-l="Статус"><b style="color:${COL[r.status]}">${SIGN[r.status]} ${STATUS[r.status]}</b>${weak ? ' <small class="bad">провери съвпадението</small>' : ''}</td>
        <td data-l="Преброен артикул">${r.i == null ? esc(r.item) : `<select data-link="${r.i}" aria-label="Свържи ${esc(r.name)}">${opts(r.key)}</select>`}</td></tr>`;
    }).join('') || '<tr><td colspan="6">Няма разлики.</td></tr>';
    $('rrows').querySelectorAll('[data-link]').forEach((s) => (s.onchange = () => { list.links[s.dataset.link] = s.value || null; save(); renderRecon(); }));
  }
  $('rfilter').onchange = renderRecon;

  $('rcsv').onclick = () => {
    const { rows } = reconcile(list.rows, counted(), list.links);
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"', T = { inv: 'Инвентаризация', recv: 'Приемане на стока', check: 'Проверка на наличност' };
    const head = [`${T[list.type] || ''}: ${list.title || ''}`, $('cli').value.trim(), new Date().toLocaleString('bg-BG')].map(q).join(';');
    const lines = [head, '', ['Артикул по списъка', 'Код', 'Очаквано', 'Преброено', 'Разлика', 'Мярка', 'Статус', 'Преброен артикул', 'Бележка'].map(q).join(';')];
    rows.forEach((r) => lines.push([r.name, r.code, r.exp ?? '', r.got ?? '', r.diff ?? '', r.unit, STATUS[r.status], r.item, [r.unconf ? 'непотвърден брой' : '', r.manual ? 'ръчно свързано' : ''].filter(Boolean).join(', ')].map(q).join(';')));
    D.shareFile(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `sverka-${(norm($('cli').value) || 'klient').replace(/\s/g, '-')}-${new Date().toISOString().slice(0, 10)}.csv`, 'Сверка');
  };

  /* ---------- Помощ при броенето ---------- */
  function datalist() { $('itemlist').innerHTML = (list?.rows || []).filter((r) => r.name).map((r) => `<option value="${esc(r.name)}">`).join(''); }
  $('item').addEventListener('change', () => {
    if (!list?.rows.length) return;
    const r = bestRow(list.rows, $('item').value);
    if (!r) { $('itemhint').textContent = 'Този артикул го няма в списъка.'; return; }
    if ($('item').value !== r.name) $('item').value = r.name; // същото изписване като в списъка
    if ($('exp').value === '' && r.qty != null) { $('exp').value = r.qty; $('exp').dispatchEvent(new Event('input')); }
    $('itemhint').textContent = `От списъка: очаквано ${r.qty ?? '—'} ${r.unit || ''}`;
  });

  $('cli').addEventListener('change', load);
  D.onMode(modeUi); D.onRecs(renderRecon);
  modeUi(); load();
}
