// Модул „Етикети“: кой етикет на рафта към кой продукт се отнася.
// Ползва същата камера и проверка на качеството (capture.js). Броенето и описът не го засягат.
import * as C from './capture.js';

const ST = {
  ok: { c: '#00a862', w: 'съвпада' },
  check: { c: '#f0a000', w: 'провери' },
  none: { c: '#d93025', w: 'без продукт' },
};

export function initLabels(D) {
  const { $, esc } = D;
  const cv = $('lcv'), cx = cv.getContext('2d');
  let base = null, qinfo = null, override = false;
  let products = [], labels = [], links = {}; // links[labelId] = { product, conf, why }
  let tool = null, sel = null, drag = null, down = null, pendingLabel = null, busy = false, aiDone = false;
  const lmsg = (t) => ($('lst').textContent = t);

  /* ---------- Състояние на етикет ---------- */
  const status = (l) => {
    const k = links[l.id];
    if (!k || !k.product) return 'none';
    if (k.why !== 'ръчно' && k.conf < 0.6) return 'check';
    return 'ok';
  };
  const prodOf = (id) => products.find((p) => p.id === id);
  const noLabel = () => products.filter((p) => !Object.values(links).some((k) => k.product === p.id));
  const tag = (i) => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : ''); // A, B, C…

  /* ---------- Рисуване ---------- */
  function paint(ctx, W, H, img) {
    ctx.drawImage(img, 0, 0, W, H);
    const lw = Math.max(3, W / 320), fs = Math.max(14, W / 55);
    ctx.font = `700 ${fs}px system-ui,sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    const B = (b) => [b[0] * W, b[1] * H, b[2] * W, b[3] * H];
    const lost = new Set(noLabel().map((p) => p.id));
    products.forEach((p, i) => {
      const [x, y, w, h] = B(p.box);
      ctx.lineWidth = lw; ctx.setLineDash(lost.has(p.id) ? [lw * 3, lw * 2] : []);
      ctx.strokeStyle = lost.has(p.id) ? ST.none.c : 'rgba(255,255,255,.95)'; ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      const t = tag(i), r = fs * 0.85;
      ctx.fillStyle = lost.has(p.id) ? ST.none.c : '#1b1f1d'; ctx.beginPath(); ctx.arc(x + r + 4, y + r + 4, r, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(t, x + r + 4, y + r + 5);
    });
    labels.forEach((l, i) => {
      const s = ST[status(l)], [x, y, w, h] = B(l.box), k = links[l.id], p = k?.product && prodOf(k.product);
      if (p) { // стрелка от горния ръб на етикета към долния ръб на продукта
        const [px, py, pw, ph] = B(p.box);
        const x0 = x + w / 2, y0 = y, x1 = Math.min(px + pw - 4, Math.max(px + 4, x0)), y1 = py + ph;
        const head = Math.max(12, W / 70), a = Math.atan2(y1 - y0, x1 - x0);
        ctx.strokeStyle = s.c; ctx.fillStyle = s.c; ctx.lineWidth = lw * 1.3;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1 - Math.cos(a) * head * 0.6, y1 - Math.sin(a) * head * 0.6); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x1, y1);
        ctx.lineTo(x1 - head * Math.cos(a - 0.45), y1 - head * Math.sin(a - 0.45));
        ctx.lineTo(x1 - head * Math.cos(a + 0.45), y1 - head * Math.sin(a + 0.45)); ctx.closePath(); ctx.fill();
      }
      ctx.lineWidth = sel === l.id ? lw * 2.4 : lw * 1.4; ctx.strokeStyle = s.c;
      ctx.fillStyle = s.c + '33'; ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
      const r = fs * 0.85, bx = x + w / 2, by = y + h + r + 4;
      ctx.fillStyle = s.c; ctx.beginPath(); ctx.arc(bx, by, r, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(status(l) === 'none' ? '✕' : String(i + 1), bx, by + 1);
    });
    if (drag) { ctx.setLineDash([lw * 3, lw * 2]); ctx.lineWidth = lw; ctx.strokeStyle = '#ffb020'; ctx.strokeRect(drag.x * W, drag.y * H, drag.w * W, drag.h * H); ctx.setLineDash([]); }
  }
  function draw() {
    if (!base) return;
    paint(cx, cv.width, cv.height, base);
    table();
  }

  /* ---------- Таблица ---------- */
  function table() {
    const rows = labels.map((l, i) => {
      const st = status(l), k = links[l.id], pi = k?.product ? products.findIndex((p) => p.id === k.product) : -1;
      const pr = pi >= 0 ? `${tag(pi)} · ${esc(products[pi].name)}` : '—';
      return `<tr><td data-l="№"><b style="color:${ST[st].c}">${i + 1}</b></td>
        <td data-l="Етикет"><input data-i="${i}" class="ltext" value="${esc(l.text)}" aria-label="Текст на етикет ${i + 1}"></td>
        <td data-l="Цена">${esc(l.price)}${l.promo ? ' <small>промо</small>' : ''}</td>
        <td data-l="Продукт">${pr}</td>
        <td data-l="Статус"><span style="color:${ST[st].c};font-weight:700">${st === 'ok' ? '✓' : st === 'check' ? '?' : '✕'} ${ST[st].w}</span>${k?.why ? ` <small>(${esc(k.why)})</small>` : ''}</td></tr>`;
    });
    noLabel().forEach((p) => rows.push(`<tr><td data-l="№"><b style="color:${ST.none.c}">—</b></td><td data-l="Етикет">—</td><td data-l="Цена"></td>
      <td data-l="Продукт">${tag(products.indexOf(p))} · ${esc(p.name)}</td><td data-l="Статус"><span style="color:${ST.none.c};font-weight:700">✕ без етикет</span></td></tr>`));
    $('lrows').innerHTML = rows.join('') || '<tr><td colspan="5">Още няма етикети.</td></tr>';
    $('lrows').querySelectorAll('.ltext').forEach((inp) => (inp.onchange = () => { labels[+inp.dataset.i].text = inp.value; }));
    const n = { ok: 0, check: 0, none: 0 }; labels.forEach((l) => n[status(l)]++);
    $('lsum').textContent = labels.length || products.length ? `✓ ${n.ok} съвпадат · ? ${n.check} за проверка · ✕ ${n.none} без продукт · ${noLabel().length} продукта без етикет` : '';
    $('lsave').disabled = $('lexport').disabled = !base || !labels.length || D.readOnly();
  }

  /* ---------- Снимка ---------- */
  function canAI() { $('lai').disabled = !base || busy || D.readOnly() || D.getMode() === 'local' || !(qinfo && (qinfo.ok || override)) || !!tool; $('lai').textContent = D.getMode() === 'local' ? 'AI е изключен' : 'Свържи с AI'; }
  function showQ() {
    const L = [];
    if (qinfo) {
      qinfo.issues.forEach((i) => L.push(`<li class="${i.block && !override ? 'block' : ''}">${esc(i.t)}</li>`));
      if (!qinfo.issues.length) L.push(`<li class="good">Качество: добро (${qinfo.w}×${qinfo.h}). Текстът на етикетите трябва да се чете на снимката.</li>`);
    }
    $('lqual').innerHTML = L.join(''); $('lover').hidden = !qinfo || qinfo.ok || override;
  }
  async function setImage(canvas) {
    base = C.limit(canvas, 3000); cv.width = base.width; cv.height = base.height; cv.hidden = false; $('lempty').hidden = true;
    products = []; labels = []; links = {}; sel = null; tool = null; override = false; aiDone = false; pendingLabel = null;
    qinfo = C.quality(base); // баркодовете по етикетите не се замазват автоматично: етикетите се проверяват
    $('ltools').hidden = false; toolBtns(); showQ(); canAI(); draw();
    lmsg(D.getMode() === 'local' ? 'AI е изключен: свържи етикетите ръчно с „Ръчна връзка“.' : 'Натисни „Свържи с AI“ или свържи ръчно.');
  }
  function reset() { base = null; cv.hidden = true; $('lempty').hidden = false; $('ltools').hidden = true; $('lqual').innerHTML = ''; products = []; labels = []; links = {}; table(); canAI(); }

  $('lcam').onclick = () => D.openCam(C.askTilt(), (c) => setImage(c));
  $('lnew').onclick = () => { const p = C.askTilt(); reset(); D.openCam(p, (c) => setImage(c)); };
  $('lfile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const b = await createImageBitmap(f); const c = document.createElement('canvas'); c.width = b.width; c.height = b.height; c.getContext('2d').drawImage(b, 0, 0); setImage(c); }
    catch (x) { lmsg('Снимката не може да се отвори.'); }
  };
  $('lover').onclick = () => { override = true; showQ(); canAI(); };

  /* ---------- Инструменти ---------- */
  function toolBtns() {
    $('lman').classList.toggle('on', tool === 'manual'); $('lblur').classList.toggle('on', tool === 'blur');
    $('ltip').textContent = tool === 'manual' ? (pendingLabel ? 'Сега докосни продукта, към който е етикетът.' : 'Докосни етикет, после продукта над него. Получава се стрелка.')
      : tool === 'blur' ? 'Плъзни върху каквото трябва да се скрие. Натисни „Замажи част“ отново, за да спреш.'
      : 'Докосни етикет, после правилния продукт, за да поправиш връзката. Докосни празно място, за да махнеш връзката.';
  }
  $('lman').onclick = () => { tool = tool === 'manual' ? null : 'manual'; pendingLabel = null; sel = null; toolBtns(); canAI(); draw(); };
  $('lblur').onclick = () => { tool = tool === 'blur' ? null : 'blur'; sel = null; toolBtns(); canAI(); draw(); };

  const hit = (arr, p) => arr.find((o) => p[0] >= o.box[0] && p[0] <= o.box[0] + o.box[2] && p[1] >= o.box[1] && p[1] <= o.box[1] + o.box[3]);
  const pos = (e) => { const b = cv.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]; };
  const around = (p, w, h) => [Math.max(0, p[0] - w / 2), Math.max(0, p[1] - h / 2), w, h];
  cv.addEventListener('pointerdown', (e) => { if (!base) return; down = pos(e); if (tool === 'blur') { cv.setPointerCapture(e.pointerId); drag = { x: down[0], y: down[1], w: 0, h: 0 }; } });
  cv.addEventListener('pointermove', (e) => { if (tool !== 'blur' || !drag) return; const p = pos(e); drag = { x: Math.min(down[0], p[0]), y: Math.min(down[1], p[1]), w: Math.abs(p[0] - down[0]), h: Math.abs(p[1] - down[1]) }; draw(); });
  cv.addEventListener('pointerup', (e) => {
    if (!down || !base) return;
    const p = pos(e);
    if (tool === 'blur') { if (drag && drag.w > 0.005 && drag.h > 0.005) C.redact(base, drag); drag = null; down = null; draw(); return; }
    if (tool === 'manual') {
      if (!pendingLabel) {
        let l = hit(labels, p);
        if (!l) { l = { id: 'm' + Date.now().toString(36), text: '', price: '', promo: false, box: around(p, 0.09, 0.05) }; labels.push(l); }
        pendingLabel = l.id; sel = l.id;
      } else {
        let pr = hit(products, p);
        if (!pr) { pr = { id: 'q' + Date.now().toString(36), name: 'продукт', box: around(p, 0.14, 0.16) }; products.push(pr); }
        links[pendingLabel] = { product: pr.id, conf: 1, why: 'ръчно' }; pendingLabel = null; sel = null;
      }
      toolBtns(); draw(); down = null; return;
    }
    const l = hit(labels, p);
    if (l) sel = sel === l.id ? null : l.id;
    else if (sel) {
      const pr = hit(products, p);
      links[sel] = pr ? { product: pr.id, conf: 1, why: 'ръчно' } : { product: null, conf: 1, why: 'ръчно' };
      sel = null;
    }
    down = null; draw();
  });

  /* ---------- AI ---------- */
  $('lai').onclick = async () => {
    if (!base || busy || D.getMode() === 'local') return;
    const blob = await D.jpeg(C.limit(base, 1800));
    if (D.getMode() === 'ask' && !(await D.confirmSend(blob))) { lmsg('Не е изпратено нищо.'); return; }
    busy = true; canAI(); const t0 = Date.now(), tk = setInterval(() => lmsg(`Свързвам етикетите… ${Math.round((Date.now() - t0) / 1000)} с`), 1000);
    try {
      const r = await D.api('/api/labels', { image: await D.toB64(blob) });
      products = r.products || []; labels = r.labels || []; links = {};
      (r.links || []).forEach((k) => { if (labels.some((l) => l.id === k.label)) links[k.label] = { product: k.product && prodOf(k.product) ? k.product : null, conf: k.conf, why: k.why }; });
      aiDone = true; draw();
      lmsg(`${labels.length} етикета и ${products.length} продукта. Провери жълтите и червените: докосни етикет, после правилния продукт.${r.note ? ' ' + r.note : ''}`);
    } catch (e) { lmsg('Неуспешно: ' + (e.message || e)); }
    clearInterval(tk); busy = false; canAI();
  };

  /* ---------- Изображение и запис ---------- */
  async function exportCanvas(maxW = 2400) {
    const s = Math.min(1, maxW / base.width), W = Math.round(base.width * s), H = Math.round(base.height * s);
    const band = Math.max(90, Math.round(H * 0.09)), c = document.createElement('canvas'); c.width = W; c.height = H + band;
    const x = c.getContext('2d'); paint(x, W, H, base);
    x.fillStyle = '#fff'; x.fillRect(0, H, W, band);
    const fs = Math.round(band * 0.26), n = { ok: 0, check: 0, none: 0 }; labels.forEach((l) => n[status(l)]++);
    x.textAlign = 'left'; x.textBaseline = 'middle'; x.font = `700 ${fs}px system-ui,sans-serif`;
    let px = 20;
    [['✓ съвпада', ST.ok.c, n.ok], ['? провери', ST.check.c, n.check], ['✕ без продукт', ST.none.c, n.none], ['без етикет', ST.none.c, noLabel().length]].forEach(([t, col, k]) => {
      const s2 = `${t}: ${k}`; x.fillStyle = col; x.fillText(s2, px, H + band * 0.33); px += x.measureText(s2).width + 28;
    });
    x.fillStyle = '#333'; x.font = `${Math.round(fs * 0.85)}px system-ui,sans-serif`;
    x.fillText([$('cli').value.trim(), $('lzone').value.trim(), new Date().toLocaleString('bg-BG')].filter(Boolean).join(' · '), 20, H + band * 0.72);
    return c;
  }
  $('lexport').onclick = async () => { const c = await exportCanvas(); D.shareFile(await D.jpeg(c, 0.9), `etiketi-${($('lzone').value.trim() || 'raft').replace(/[^\p{L}\p{N}]+/gu, '-')}-${new Date().toISOString().slice(0, 10)}.jpg`, 'Проверка на етикети'); };
  $('lsave').onclick = async () => {
    if (D.readOnly()) return;
    const c = await exportCanvas(1200);
    const rec = {
      id: 'e' + Date.now().toString(36), t: Date.now(), client: $('cli').value.trim(), zone: $('lzone').value.trim(), who: $('who').value.trim(), mode: D.getMode(), ai: aiDone,
      items: labels.map((l, i) => { const k = links[l.id], p = k?.product && prodOf(k.product); return { n: i + 1, text: l.text, price: l.price, promo: l.promo, product: p ? p.name : '', status: status(l), why: k?.why || '' }; })
        .concat(noLabel().map((p) => ({ n: null, text: '', price: '', promo: false, product: p.name, status: 'nolabel', why: '' }))),
      img: c.toDataURL('image/jpeg', 0.75), ph: await C.sha256(await D.jpeg(base, 0.92)),
    };
    try { await D.putLabel(rec); lmsg('Записано в отчета за етикети.'); history(); reset(); } catch (e) { lmsg('Записът не мина: ' + (e.message || e)); }
  };

  async function history() {
    let all = [];
    try { all = await D.allLabels(); } catch (e) {}
    all.sort((a, b) => b.t - a.t);
    const W = { ok: '✓', check: '?', none: '✕', nolabel: 'без етикет' };
    $('lhist').innerHTML = all.slice(0, 30).map((r) => {
      const n = (k) => r.items.filter((i) => i.status === k).length;
      return `<li><img alt="" src="${String(r.img).startsWith('data:image/jpeg') ? esc(r.img) : ''}"><div><b>${esc(r.zone || 'без зона')}</b> · ${esc(new Date(r.t).toLocaleString('bg-BG'))}<br>
        <small>${W.ok} ${n('ok')} · ${W.check} ${n('check')} · ${W.none} ${n('none')} · без етикет ${n('nolabel')}${r.client ? ' · ' + esc(r.client) : ''}</small><br>
        <button data-id="${esc(r.id)}" class="lsh">Сподели изображението</button></div></li>`;
    }).join('') || '<li>Още няма записани проверки.</li>';
    $('lhist').querySelectorAll('.lsh').forEach((b) => (b.onclick = async () => {
      const r = all.find((x) => x.id === b.dataset.id); if (!r) return;
      const blob = await (await fetch(r.img)).blob(); D.shareFile(blob, `etiketi-${r.id}.jpg`, 'Проверка на етикети');
    }));
  }
  $('lcsv').onclick = async () => {
    let all = []; try { all = await D.allLabels(); } catch (e) {}
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"', W = { ok: 'съвпада', check: 'провери', none: 'без продукт', nolabel: 'продукт без етикет' };
    const lines = [['Дата и час', 'Клиент / обект', 'Зона', '№ етикет', 'Текст на етикета', 'Цена', 'Промо', 'Продукт', 'Статус', 'Връзка', 'Отпечатък на снимката'].map(q).join(';')];
    all.sort((a, b) => a.t - b.t).forEach((r) => r.items.forEach((i) => lines.push([new Date(r.t).toLocaleString('bg-BG'), r.client, r.zone, i.n ?? '', i.text, i.price, i.promo ? 'да' : '', i.product, W[i.status], i.why, r.ph].map(q).join(';'))));
    D.shareFile(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `etiketi-otchet-${new Date().toISOString().slice(0, 10)}.csv`, 'Отчет за етикети');
  };

  D.onMode(canAI);
  history(); table(); canAI();
}
