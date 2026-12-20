// POST /api/list — разчита снимка на списък или документ (стокова разписка, фактура, ръкописен лист)
// и връща редовете: артикул, код, количество, мярка.
import { checkServerLicense, askClaude, REASON, CORS } from './count.mjs';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...CORS } });

const PROMPT = `На снимката има списък със стоки: стокова разписка, фактура, разпечатка от склада или ръкописен лист.
Препиши всеки ред със стока. За всеки ред дай: име на артикула (както е написано), код или баркод, ако има, количество (само числото) и мярка (бр., кг, кашона…).
Правила:
- Не измисляй. Ако нещо не се чете, пиши "?" и сложи conf под 0.5.
- Пропусни заглавия, суми, ДДС, подписи и редове без стока.
- Количеството е броят доставени или налични единици, НЕ цената.
Върни САМО JSON: {"title":"вид на документа, напр. Стокова разписка №123","rows":[{"name":"...","code":"","qty":12,"unit":"бр.","conf":0.9}],"note":"кратка забележка на български или празно"}`;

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
  const got = await askClaude(image, PROMPT, 8000);
  if (got.error) return json(got.status, { error: got.error });
  const o = got.out || {};
  const rows = (Array.isArray(o.rows) ? o.rows : []).slice(0, 500).map((r) => ({
    name: String(r.name || '').trim(), code: String(r.code || '').trim(),
    qty: r.qty == null || r.qty === '' || isNaN(+r.qty) ? null : +r.qty, unit: String(r.unit || '').trim(),
    conf: Math.min(1, Math.max(0, +r.conf || 0)),
  })).filter((r) => r.name);
  return json(200, { title: String(o.title || ''), rows, note: String(o.note || '') });
};

export const config = { path: '/api/list' };
