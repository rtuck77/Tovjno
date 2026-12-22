// След „cap add android“: маха интернета и облачния архив, добавя камера, икона и версия.
import fs from 'node:fs';
import path from 'node:path';
const man = 'android/app/src/main/AndroidManifest.xml';
let x = fs.readFileSync(man, 'utf8');
x = x.replace(/<uses-permission android:name="android.permission.INTERNET"\s*\/>/g, '');
if (!x.includes('xmlns:tools')) x = x.replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ');
x = x.replace('<application', `<uses-permission android:name="android.permission.INTERNET" tools:node="remove" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" tools:node="remove" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.VIBRATE" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="29" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <application`);
x = x.replace('android:allowBackup="true"', 'android:allowBackup="false" android:fullBackupContent="false" android:requestLegacyExternalStorage="true"');
if (!x.includes('allowBackup="false"')) throw new Error('allowBackup не е изключен');
fs.writeFileSync(man, x);

const act = 'android/app/src/main/java/bg/tochno/broene/MainActivity.java';
fs.writeFileSync(act, `package bg.tochno.broene;

import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
}
`);
const res = 'android/app/src/main/res';
for (const d of fs.readdirSync(res)) for (const f of fs.readdirSync(path.join(res, d))) {
  const t = path.join(res, d, f);
  if (f === 'ic_launcher_foreground.png') fs.copyFileSync('scripts/icon-fg.png', t);
  else if (/^ic_launcher(_round)?\.png$/.test(f)) fs.copyFileSync('scripts/icon.png', t);
  else if (f === 'splash.png') fs.copyFileSync('scripts/splash.png', t);
}
fs.writeFileSync(path.join(res, 'values/ic_launcher_background.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="ic_launcher_background">#063B2D</color></resources>\n');
const g = 'android/app/build.gradle', run = process.env.RUN_NUMBER ?? '1';
fs.writeFileSync(g, fs.readFileSync(g, 'utf8').replace(/versionCode \d+/, `versionCode ${run}`).replace(/versionName "[^"]+"/, `versionName "1.0.${run}"`));
console.log('Android: без интернет, без облачен архив, версия 1.0.' + run);
