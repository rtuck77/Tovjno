// www → dist: един файл с код, шрифтове и четец на кодове, всичко вътре в приложението.
import fs from 'node:fs';
import { build } from 'esbuild';
const nm = 'node_modules/', cp = (a, b) => fs.cpSync(a, b, { recursive: true });
fs.rmSync('dist', { recursive: true, force: true }); fs.mkdirSync('dist/vendor/fonts', { recursive: true }); fs.mkdirSync('dist/vendor/zxing', { recursive: true });
for (const f of ['index.html', 'compat.js', 'decode-worker.js', 'img']) cp('www/' + f, 'dist/' + f);
const F = nm + '@fontsource-variable/manrope/files/manrope-', C = nm + '@fontsource/cormorant-garamond/files/cormorant-garamond-';
for (const [a, b] of [[F + 'cyrillic-wght-normal', 'manrope-cyrillic'], [F + 'latin-wght-normal', 'manrope-latin'], [C + 'cyrillic-700-normal', 'cormorant-cyrillic'], [C + 'latin-700-normal', 'cormorant-latin'], [nm + '@fontsource-variable/inter/files/inter-latin-wght-normal', 'inter-latin']]) cp(a + '.woff2', `dist/vendor/fonts/${b}.woff2`);
cp(nm + 'zxing-wasm/dist/iife/reader/index.js', 'dist/vendor/zxing/index.js');
cp(nm + 'zxing-wasm/dist/reader/zxing_reader.wasm', 'dist/vendor/zxing/zxing_reader.wasm');
const run = process.env.RUN_NUMBER ?? '0', day = new Date().toISOString().slice(0, 10);
fs.writeFileSync('www/build.js', `export const BUILD = '${day}', VERSION = '1.0.${run}';\n`);
const opt = { target: 'chrome74', charset: 'utf8', logLevel: 'info' };
await build({ ...opt, entryPoints: ['www/app.js'], bundle: true, format: 'iife', minify: true, outfile: 'dist/app.js' });
await build({ ...opt, entryPoints: ['www/style.css'], outfile: 'dist/style.css' });
