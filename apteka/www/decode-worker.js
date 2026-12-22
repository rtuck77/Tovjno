// Разчита кодове от кадър на камерата. Всичко става на устройството.
importScripts('vendor/zxing/index.js');
const Z = self.ZXingWASM;
const ready = Z.prepareZXingModule({ overrides: { locateFile: (p) => new URL('vendor/zxing/' + p, self.location.href).href }, fireImmediately: true });
ready.then(() => postMessage({ ready: true }), (e) => postMessage({ fail: String(e) }));
const OPT = { formats: ['DataMatrix', 'EAN13', 'EAN8', 'UPCA', 'Code128'], tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, maxNumberOfSymbols: 6, textMode: 'Plain' };
onmessage = async ({ data }) => {
  try {
    const r = await Z.readBarcodes(data.image, OPT);
    postMessage({ id: data.id, codes: r.filter((x) => x.isValid !== false && !x.error).map((x) => ({ text: x.bytes?.length ? String.fromCharCode(...x.bytes) : x.text, fmt: String(x.format).replace(/[-_ ]/g, '') })) });
  } catch (e) { postMessage({ id: data.id, codes: [], err: String(e) }); }
};
