// www → dist: един файл с код, шрифтове и четец на кодове, всичко вътре в приложението.
import fs from 'node:fs';
import { build, transform } from 'esbuild';
const nm = 'node_modules/', cp = (a, b) => fs.cpSync(a, b, { recursive: true });
fs.rmSync('dist', { recursive: true, force: true }); fs.mkdirSync('dist/vendor/fonts', { recursive: true }); fs.mkdirSync('dist/vendor/zxing', { recursive: true });
for (const f of ['index.html', 'compat.js', 'img']) cp('www/' + f, 'dist/' + f);
const F = nm + '@fontsource-variable/manrope/files/manrope-', C = nm + '@fontsource/cormorant-garamond/files/cormorant-garamond-';
for (const [a, b] of [[F + 'cyrillic-wght-normal', 'manrope-cyrillic'], [F + 'latin-wght-normal', 'manrope-latin'], [C + 'cyrillic-700-normal', 'cormorant-cyrillic'], [C + 'latin-700-normal', 'cormorant-latin'], [nm + '@fontsource-variable/inter/files/inter-latin-wght-normal', 'inter-latin']]) cp(a + '.woff2', `dist/vendor/fonts/${b}.woff2`);
cp(nm + 'zxing-wasm/dist/reader/zxing_reader.wasm', 'dist/vendor/zxing/zxing_reader.wasm');
const run = process.env.RUN_NUMBER ?? '0', day = new Date().toISOString().slice(0, 10);
fs.writeFileSync('www/build.js', `export const BUILD = '${day}', VERSION = '1.0.${run}';\n`);
const opt = { target: 'chrome74', charset: 'utf8', logLevel: 'info' };
await build({ ...opt, entryPoints: ['www/app.js'], bundle: true, format: 'iife', minify: true, outfile: 'dist/app.js' });
for (const [a, b] of [[nm + 'zxing-wasm/dist/iife/reader/index.js', 'dist/vendor/zxing/index.js'], ['www/decode-worker.js', 'dist/decode-worker.js']]) fs.writeFileSync(b, (await transform(fs.readFileSync(a, 'utf8'), { ...opt, logLevel: 'error' })).code);
await build({ ...opt, entryPoints: ['www/style.css'], outfile: 'dist/style.css' });
// По-стар WebView не знае clamp(): за него има втори файл с най-малките стойности.
const css = fs.readFileSync('www/style.css', 'utf8').replace(/clamp\(([^,()]+),(?:[^()]|\([^()]*\))*\)/g, '$1').replace(/min\(([^,()]+),(calc\([^()]*\))\)/g, '$2');
if (/clamp\(/.test(css.replace(/@supports[^{]*/g, ''))) throw new Error('clamp остана в style-old.css');
fs.writeFileSync('dist/style-old.css', (await transform(css, { ...opt, loader: 'css', logLevel: 'error' })).code);
