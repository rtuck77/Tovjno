// Стъпка от построяването на APK (вика се от GitHub Actions след „npx cap add android“):
// добавя разрешение за камерата и слага иконата на „Точно“.
import fs from 'fs';
import path from 'path';

const man = 'android/app/src/main/AndroidManifest.xml';
let x = fs.readFileSync(man, 'utf8');
if (!x.includes('android.permission.CAMERA')) {
  x = x.replace('<application', '<uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera" android:required="false" />\n\n    <application');
  fs.writeFileSync(man, x);
}

const res = 'android/app/src/main/res';
fs.rmSync(path.join(res, 'mipmap-anydpi-v26'), { recursive: true, force: true }); // без адаптивната икона на Capacitor
for (const d of fs.readdirSync(res).filter((d) => d.startsWith('mipmap-'))) {
  for (const f of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
    const t = path.join(res, d, f);
    if (fs.existsSync(t)) fs.copyFileSync('public/icons/icon-512.png', t);
  }
}
console.log('Разрешение за камерата и икона: готово');
