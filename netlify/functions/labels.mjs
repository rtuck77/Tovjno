// POST /api/labels — намира продуктите и етикетите на рафта и казва кой етикет към кой продукт е.
import { checkServerLicense, askClaude, REASON, CORS } from './count.mjs';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...CORS } });

const PROMPT = `Снимката е рафт в магазин. Намери:
1) всеки продукт – група еднакви опаковки е ЕДИН продукт;
2) всеки ценови или промоционален етикет на ръба на рафта (обикновено под продукта; цветните, напр. зелени, жълти или червени, често са промоционални).
За всеки етикет прочети: името на продукта, грамажа, цената и промо цената, ако има. Не измисляй текст – ако нещо не се чете, пиши "нечетимо".
Свържи всеки етикет с продукта, за който се отнася: първо по съвпадение на името, марката и грамажа; ако текстът не се чете – по позиция (продуктът точно над етикета). Ако няма такъв продукт на снимката, product е null.
Кутийки: [x, y, ширина, височина] в части от 0 до 1 спрямо цялата снимка, x и y са горният ляв ъгъл.
Върни САМО JSON:
{"products":[{"id":"P1","name":"кратко име","box":[0.1,0.1,0.2,0.3]}],
 "labels":[{"id":"L1","text":"какво пише","price":"2,49 €","promo":true,"box":[0.1,0.45,0.08,0.05]}],
 "links":[{"label":"L1","product":"P1","conf":0.9,"why":"име"}],
 "note":"кратка забележка на български или празно"}
"why" е "име" (съвпада текстът) или "позиция" (само по място). conf е от 0 до 1.`;

const box = (b) => (Array.isArray(b) && b.length === 4 ? b.map((v) => Math.min(1, Math.max(0, +v || 0))) : null);

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Само POST.' });
  let body;
  try { body = await req.json(); } catch (e) { return json(400, { error: 'Невалидна заявка.' }); }
  const { license, image } = body || {};
  const lic = await checkServerLicense(license);
  if (!lic.ok) return json(403, { error: REASON[lic.reason] || 'Невалиден лиценз.', reason: lic.reason });
  if (typeof image !== 'string' || image.length < 100) return json(400, { error: 'Липсва снимка.' });
  if (image.length > 7_000_000) return json(413, { error: 'Снимката е твърде голяма.' });

  const got = await askClaude(image, PROMPT, 6000);
  if (got.error) return json(got.status, { error: got.error });
  const o = got.out || {};
  const A = (x) => (Array.isArray(x) ? x : []);
  return json(200, {
    products: A(o.products).slice(0, 80).map((p) => ({ id: String(p.id || ''), name: String(p.name || ''), box: box(p.box) })).filter((p) => p.box),
    labels: A(o.labels).slice(0, 80).map((l) => ({ id: String(l.id || ''), text: String(l.text || ''), price: String(l.price || ''), promo: !!l.promo, box: box(l.box) })).filter((l) => l.box),
    links: A(o.links).slice(0, 120).map((k) => ({ label: String(k.label || ''), product: k.product == null ? null : String(k.product), conf: Math.min(1, Math.max(0, +k.conf || 0)), why: String(k.why || '') })),
    note: String(o.note || ''),
  });
};

export const config = { path: '/api/labels' };
