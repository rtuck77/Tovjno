// Проверка върху истински Android (емулатор): без интернет, камера, разчитане, скенер, запис на отчет, рестарт.
import { execFileSync as x } from 'node:child_process';
import fs from 'node:fs';
const [, , apk, fix, out] = process.argv, PK = 'bg.tochno.broene', adb = (...a) => x('adb', a, { encoding: 'utf8', maxBuffer: 1e8 }), wait = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(out, { recursive: true });
const F = JSON.parse(fs.readFileSync(fix)), log = [], say = (ok, t) => { log.push(`${ok ? 'ДА' : 'НЕ'}  ${t}`); console.log(log.at(-1)); fs.writeFileSync(`${out}/rezultat.txt`, log.join('\n') + '\n'); };
const shot = (n) => fs.writeFileSync(`${out}/${n}.png`, x('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8 }));
let ws, id = 0; const pend = new Map();
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const pid = adb('shell', 'pidof', PK).trim().split(' ')[0];
      adb('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${pid}`);
      const t = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((p) => p.url.startsWith('https://localhost'));
      if (t) { ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; }); ws.onmessage = (m) => { const d = JSON.parse(m.data); pend.get(d.id)?.(d); pend.delete(d.id); }; return; }
    } catch { /* още тръгва */ }
    await wait(1500);
  }
  throw new Error('приложението не отговаря');
}
const js = async (e) => { const n = ++id, r = await new Promise((ok) => { pend.set(n, ok); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: e, awaitPromise: true, returnByValue: true, userGesture: true } })); }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value; };
const until = async (e, s = 25) => { for (let i = 0; i < s * 4; i++) { if (await js(e).catch(() => false)) return true; await wait(250); } return false; };
const cnt = `(document.querySelector('.cnt b')||{}).textContent`;
try {
  adb('install', '-r', apk);
  const perms = adb('shell', 'dumpsys', 'package', PK), req = perms.match(/requested permissions:([\s\S]*?)install permissions/)?.[1].match(/android\.permission\.\w+/g) ?? [];
  say(!req.includes('android.permission.INTERNET'), 'Няма разрешение за интернет. Разрешения: ' + req.map((p) => p.split('.').pop()).join(', '));
  adb('shell', 'pm', 'grant', PK, 'android.permission.CAMERA');
  if (/WRITE_EXTERNAL/.test(req.join())) for (const p of ['WRITE', 'READ']) adb('shell', 'pm', 'grant', PK, `android.permission.${p}_EXTERNAL_STORAGE`);
  adb('shell', 'am', 'start', '-n', `${PK}/.MainActivity`); await connect();
  say(await until('window.__ready===true', 40), 'Приложението тръгва без интернет. ' + (await js('navigator.userAgent')).match(/Android [\d.]+|Chrome\/\d+/g).join(', '));
  await wait(1500); shot('1-nachalo');
  await js(`document.getElementById('go').click()`);
  const vid = await until(`document.getElementById('video').videoWidth>0`, 30); if (!vid) console.log('   ', await js(`document.getElementById('camtxt').textContent`), adb('logcat', '-d', '-t', '4000').split('\n').filter((l) => /Console|chromium.*(ERROR|CONSOLE)/i.test(l)).slice(-12).join('\n')); say(vid, 'Камерата се включва: ' + (await js(`document.getElementById('video').videoWidth+'×'+document.getElementById('video').videoHeight`))); await wait(1000); shot('2-kamera');
  // камерата на емулатора не вижда кутии: подаваме ѝ картини с истински кодове
  await js(`(()=>{const c=document.createElement('canvas');c.width=1280;c.height=720;const g=c.getContext('2d');window.__im=new Image();setInterval(()=>{g.drawImage(__im,0,0);g.fillRect(0,0,1,1)},50);const s=c.captureStream(20);navigator.mediaDevices.getUserMedia=async()=>s.clone();document.getElementById('camoff').click();__im.src=${JSON.stringify(F.none)};document.getElementById('camon').click()})()`);
  await until(`document.getElementById('video').videoWidth==1280`); await wait(800);
  await js(`__im.src=${JSON.stringify(F.A)}`); const t0 = Date.now();
  say(await until(`${cnt}=='1'`), `Първата кутия е разчетена и преброена за ${((Date.now() - t0) / 1000).toFixed(1)} s`); await wait(3000); shot('3-skanirano');
  say((await js(cnt)) === '1', 'Задържана кутия не се брои пак');
  await js(`__im.src=${JSON.stringify(F.none)}`); await wait(2200); await js(`__im.src=${JSON.stringify(F.B)}`);
  say(await until(`document.querySelector('.pm').textContent.includes('B77')`), 'Втора кутия, завъртян код: партидата и срокът са верни ' + (await js(`document.querySelector('.pm').textContent`)));
  await js(`__im.src=${JSON.stringify(F.none)}`); await wait(2200); await js(`__im.src=${JSON.stringify(F.A)}`);
  say((await until(`document.getElementById('flash').textContent.includes('Вече сканирана')`)) && (await js(cnt)) === '1', 'Повторно показана кутия се хваща и не се добавя'); shot('4-povtorna');
  // истински натискания на клавиши, както ги праща скенер
  const type = (c) => { adb('shell', 'input', 'text', c); adb('shell', 'input', 'keyevent', '66'); }, kb = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'));
  await js(`window.__k='';addEventListener('keydown',e=>{__k+=e.key.length>1?'<'+e.key+'>':e.key},true)`);
  type(`01${F.gA}1727020010L204121SN5512`);
  say(await until(`${cnt}=='2'`, 12), 'Код от скенер се брои, докато камерата работи'); await wait(1200); shot('5-skener');
  say(!kb(), 'Екранната клавиатура не изскача'); console.log('   фокус:', await js(`document.activeElement.id||document.activeElement.tagName`), 'съобщение:', await js(`document.getElementById('flash').textContent`), 'клавиши:', await js('__k'));
  type(`01${F.gA}1727020010L204121SN5513`);
  say(await until(`${cnt}=='3'`, 12), 'Втори код от скенер, в режим „скенер“'); await wait(1200); say(!kb(), 'Клавиатурата пак не изскача'); shot('5b-skener');
  await js(`document.getElementById('ready').click()`); say(await until(`location.hash=='#check'`), '„Готово“: втората сметка съвпада'); await wait(500); shot('6-proverka');
  await js(`location.hash='result'`); await wait(500); await js(`document.getElementById('save').click()`);
  await wait(3500); shot('7-otchet');
  const ls = (() => { try { return adb('shell', 'ls "/sdcard/Documents/Barzo broene/"').trim(); } catch { return ''; } })();
  say(/\.xlsx/.test(ls), 'Отчетът е записан в Документи: ' + ls); if (ls) fs.writeFileSync(`${out}/otchet.xlsx`, x('adb', ['exec-out', `cat "/sdcard/Documents/Barzo broene/${ls.split('\n')[0]}"`], { maxBuffer: 1e8 }));
  ws.close(); adb('shell', 'am', 'force-stop', PK); await wait(1000); adb('shell', 'am', 'start', '-n', `${PK}/.MainActivity`); await connect(); await until('window.__ready===true', 40); await js(`location.hash='scan'`);
  say(await until(`${cnt}=='3'`, 12), 'След спиране и пускане преброеното е на място');
  await js(`document.getElementById('camoff').click();document.getElementById('dlg').close()`).catch(() => {});
  adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'); adb('shell', 'wm', 'size', '1600x2560'); adb('shell', 'wm', 'density', '320'); adb('shell', 'settings', 'put', 'system', 'user_rotation', '1'); ws.close(); await wait(4000); await connect(); shot('8-tablet'); await js(`location.hash='scan'`); await wait(1500); shot('9-tablet-scan');
} catch (e) { say(false, 'ГРЕШКА: ' + e.message); try { shot('greshka'); fs.writeFileSync(`${out}/logcat.txt`, adb('logcat', '-d', '-t', '1500')); } catch { /* нищо */ } }
fs.writeFileSync(`${out}/rezultat.txt`, log.join('\n') + '\n');
process.exit(log.some((l) => l.startsWith('НЕ')) ? 1 : 0);
