// Модул „Снимка“: камера, проверка на качеството, рамка, замазване.
// Не знае нищо за броенето, описа и лицензите: връща само готова, почистена снимка.

export const Q = {
  // Прагове. Настройват се след първите истински снимки от склад.
  SHARP_MIN: 45,      // острота (дисперсия на Лапласиан върху копие 480 px)
  DARK_MAX: 55,       // средна яркост под това = тъмно
  BRIGHT_MIN: 215,    // средна яркост над това = преекспонирано
  CLIP_MAX: 0.12,     // дял на изгорели пиксели (≥250) над това = отблясъци
  MIN_SIDE: 1000,     // по-малката страна под това = ниска резолюция
  OBJ_MIN_PX: 24,     // средно разстояние между обекти под това = твърде дребни
  TILT_OK: 10,        // градуси
};

/* ---------- Камера ---------- */
export async function openCamera(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Това устройство не дава достъп до камерата от приложението.');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
  });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();
  const track = stream.getVideoTracks()[0];
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  // Броим новите кадри, за да не снимаме „застинал“ образ (напр. след входящо обаждане).
  let frames = 0, lastT = -1, poll = null;
  if (video.requestVideoFrameCallback) { const tick = () => { frames++; video.requestVideoFrameCallback(tick); }; video.requestVideoFrameCallback(tick); }
  else poll = setInterval(() => { if (video.currentTime !== lastT) { lastT = video.currentTime; frames++; } }, 50);
  return {
    stream, track,
    torch: !!caps.torch,
    get live() { return track.readyState === 'live' && !track.muted; },
    // Изчаква нов кадър до ms милисекунди. false = камерата не подава кадри.
    nextFrame(ms = 1500) {
      const f0 = frames;
      return new Promise((res) => { const t0 = Date.now(); const w = () => (frames > f0 ? res(true) : Date.now() - t0 > ms ? res(false) : setTimeout(w, 40)); w(); });
    },
    onTrouble(cb) { ['ended', 'mute'].forEach((e) => track.addEventListener(e, cb)); },
    async setTorch(on) { try { await track.applyConstraints({ advanced: [{ torch: on }] }); return true; } catch (e) { return false; } },
    stop() { clearInterval(poll); stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; },
  };
}

function frameFromVideo(video) {
  const c = document.createElement('canvas');
  c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  return c;
}

async function fullPhoto(track) {
  if (!('ImageCapture' in window)) return null;
  try {
    const blob = await new ImageCapture(track).takePhoto();
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close?.();
    return c;
  } catch (e) { return null; }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Серия: 3 кадъра от видеото + пълна снимка, ако телефонът я дава. Връща най-острия.
export async function burst(cam, video) {
  const cands = [];
  for (let i = 0; i < 3; i++) { cands.push(frameFromVideo(video)); if (i < 2) await wait(140); }
  const full = await fullPhoto(cam.track);
  if (full) cands.push(full);
  let best = null;
  for (const c of cands) {
    const s = sharpness(c);
    // Пълната снимка печели при близка острота, защото има повече пиксели.
    const score = s * (c === full ? 1.15 : 1);
    if (!best || score > best.score) best = { canvas: c, score, sharp: s };
  }
  return { canvas: limit(best.canvas, 3000), frames: cands.length, fromFull: best.canvas === full };
}

// Ограничава размера, за да не задави паметта на по-слаби таблети.
export function limit(c, max) {
  const s = Math.min(1, max / Math.max(c.width, c.height));
  if (s === 1) return c;
  const o = document.createElement('canvas');
  o.width = Math.round(c.width * s); o.height = Math.round(c.height * s);
  o.getContext('2d').drawImage(c, 0, 0, o.width, o.height);
  return o;
}

/* ---------- Качество ---------- */
function gray(c, W = 480) {
  const s = W / c.width, w = W, h = Math.max(1, Math.round(c.height * s));
  const t = document.createElement('canvas'); t.width = w; t.height = h;
  const x = t.getContext('2d', { willReadFrequently: true });
  x.drawImage(c, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return { g, w, h };
}

export function sharpness(c) {
  const { g, w, h } = gray(c);
  let n = 0, sum = 0, sq = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, l = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
    sum += l; sq += l * l; n++;
  }
  const m = sum / n;
  return sq / n - m * m;
}

export function quality(c) {
  const { g } = gray(c, 320);
  let sum = 0, clip = 0;
  for (const v of g) { sum += v; if (v >= 250) clip++; }
  const mean = sum / g.length, clipped = clip / g.length, sharp = sharpness(c);
  const issues = [];
  if (sharp < Q.SHARP_MIN) issues.push({ k: 'blur', block: true, t: 'Снимката е размазана. Задръж телефона неподвижно и снимай отново.' });
  if (mean < Q.DARK_MAX) issues.push({ k: 'dark', t: 'Тъмно е. Включи фенерчето или светлината.' });
  if (mean > Q.BRIGHT_MIN) issues.push({ k: 'bright', t: 'Снимката е преекспонирана. Отдръпни се от силната светлина.' });
  if (clipped > Q.CLIP_MAX) issues.push({ k: 'glare', t: 'Има отблясъци (фолио, лъскави повърхности). Снимай под малко по-различен ъгъл.' });
  if (sharp >= Q.SHARP_MIN) { const z = blurryRegion(c); if (z) issues.push({ k: 'part', t: `Размазано е ${z}. Фокусирай там (докосни екрана) и снимай пак.` }); }
  if (Math.min(c.width, c.height) < Q.MIN_SIDE) issues.push({ k: 'lowres', t: `Ниска резолюция (${c.width}×${c.height}). Броенето може да е неточно.` });
  return { sharp: Math.round(sharp), mean: Math.round(mean), clipped: +clipped.toFixed(3), w: c.width, h: c.height, issues, ok: !issues.some((i) => i.block) };
}

// Острота по части (3×3). Гладки участъци (стена, празен рафт) се пропускат, защото там няма какво да е остро.
const PLACE = [['горе вляво', 'горе в средата', 'горе вдясно'], ['вляво', 'в средата', 'вдясно'], ['долу вляво', 'долу в средата', 'долу вдясно']];
export function blurryRegion(c) {
  const { g, w, h } = gray(c);
  const cell = [];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) {
    const x0 = Math.max(1, Math.floor((k * w) / 3)), x1 = Math.min(w - 1, Math.floor(((k + 1) * w) / 3));
    const y0 = Math.max(1, Math.floor((r * h) / 3)), y1 = Math.min(h - 1, Math.floor(((r + 1) * h) / 3));
    let n = 0, ls = 0, lq = 0, s = 0, q = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * w + x, l = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
      ls += l; lq += l * l; s += g[i]; q += g[i] * g[i]; n++;
    }
    const sd = Math.sqrt(Math.max(0, q / n - (s / n) ** 2)), lap = lq / n - (ls / n) ** 2;
    cell.push({ r, k, sd, ratio: lap / Math.max(1, sd * sd) });
  }
  const tex = cell.filter((z) => z.sd > 12);
  if (tex.length < 3) return null;
  const med = tex.map((z) => z.ratio).sort((a, b) => a - b)[Math.floor(tex.length / 2)];
  const worst = tex.reduce((a, b) => (b.ratio < a.ratio ? b : a));
  return worst.ratio < med * 0.25 ? PLACE[worst.r][worst.k] : null;
}

// След броене: дали обектите са твърде дребни на снимката (средно разстояние до най-близкия съсед).
export function objectsTooSmall(pts, w, h) {
  if (pts.length < 4) return false;
  const P = pts.map((p) => [p[0] * w, p[1] * h]);
  const d = P.map((a, i) => Math.min(...P.map((b, j) => (i === j ? Infinity : Math.hypot(a[0] - b[0], a[1] - b[1])))));
  d.sort((a, b) => a - b);
  return d[Math.floor(d.length / 2)] < Q.OBJ_MIN_PX;
}

/* ---------- Рамка и замазване ---------- */
export function crop(c, r) {
  const x = Math.round(r.x * c.width), y = Math.round(r.y * c.height);
  const w = Math.max(16, Math.round(r.w * c.width)), h = Math.max(16, Math.round(r.h * c.height));
  const o = document.createElement('canvas'); o.width = w; o.height = h;
  o.getContext('2d').drawImage(c, x, y, w, h, 0, 0, w, h);
  return o;
}

// Плътно запълване: кодът става нечетим със сигурност (замъгляването понякога се връща обратно).
export function redact(c, r) {
  const x = c.getContext('2d');
  const px = r.x * c.width, py = r.y * c.height, pw = r.w * c.width, ph = r.h * c.height, pad = Math.max(6, 0.08 * Math.max(pw, ph));
  x.fillStyle = '#2b2f2d';
  x.fillRect(px - pad, py - pad, pw + 2 * pad, ph + 2 * pad);
}

export const canAutoCodes = () => 'BarcodeDetector' in window;

export async function findCodes(c) {
  if (!canAutoCodes()) return [];
  try {
    const found = await new window.BarcodeDetector().detect(c);
    return found.map((f) => ({ x: f.boundingBox.x / c.width, y: f.boundingBox.y / c.height, w: f.boundingBox.width / c.width, h: f.boundingBox.height / c.height }));
  } catch (e) { return []; }
}

/* ---------- Наклон ---------- */
// На iPhone разрешението се иска САМО в момента на докосване, затова askTilt() се вика първо, преди всяко чакане.
export function askTilt() {
  const D = window.DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') return D.requestPermission().then((r) => r === 'granted').catch(() => false);
  return Promise.resolve(!!D);
}
// Връща функция за спиране. cb(градуси отклонение от изправено, или null ако няма сензор).
export async function watchTilt(cb, permission) {
  if (!(await permission)) { cb(null); return () => {}; }
  const h = (e) => {
    if (e.beta == null) return cb(null);
    const a = (screen.orientation?.angle ?? window.orientation ?? 0) % 180;
    const dev = a === 0 ? Math.abs(90 - Math.abs(e.beta)) : Math.abs(90 - Math.abs(e.gamma));
    cb(Math.round(dev));
  };
  addEventListener('deviceorientation', h);
  return () => removeEventListener('deviceorientation', h);
}

export async function sha256(blob) {
  const b = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
