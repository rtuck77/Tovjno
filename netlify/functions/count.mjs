// POST /api/count — проверява лиценза и брои обектите на снимката с Claude.
// Ключът за Anthropic API е само тук, на сървъра (променлива ANTHROPIC_API_KEY в Netlify).
import { PUBLIC_KEY_JWK } from '../../public/config.js';
import { verifyLicense } from '../../public/license.js';

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...CORS } });
export { CORS };
const env = (k, d = '') => (typeof Netlify !== 'undefined' && Netlify.env?.get(k)) || process.env[k] || d;

export async function checkServerLicense(license) {
  if (!PUBLIC_KEY_JWK) return { ok: true, setup: true };
  const v = await verifyLicense(license, PUBLIC_KEY_JWK);
  if (!v.ok) return v;
  const revoked = env('REVOKED').split(',').map((s) => s.trim()).filter(Boolean);
  if (revoked.includes(v.data.id)) return { ok: false, reason: 'revoked', data: v.data };
  return v;
}


// Общо за всички AI функции: праща снимката и указанието към Claude и връща разчетения JSON.
// Снимката не се записва никъде; в дневника отива само кодът на грешката.
export async function askClaude(image, text, maxTokens = 4000) {
  const key = env('ANTHROPIC_API_KEY');
  if (!key) return { status: 500, error: 'Сървърът не е настроен: липсва ANTHROPIC_API_KEY.' };
  const r = await fetch(env('ANTHROPIC_URL', 'https://api.anthropic.com/v1/messages'), {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env('MODEL', 'claude-sonnet-5-5'),
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
        { type: 'text', text },
      ] }],
    }),
  });
  if (!r.ok) {
    console.error('Anthropic API', r.status);
    return { status: 502, error: r.status === 429 ? 'Твърде много заявки. Опитай след малко.' : 'AI услугата не отговори. Опитай пак.' };
  }
  const data = await r.json();
  const t = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) return { status: 502, error: 'AI върна неразбираем отговор. Опитай пак.' };
  try { return { out: JSON.parse(m[0]) }; } catch (e) { return { status: 502, error: 'AI върна неразбираем отговор. Опитай пак.' }; }
}

export const REASON = { format: 'Невалиден лиценз.', signature: 'Невалиден лиценз.', expired: 'Лицензът е изтекъл.', revoked: 'Лицензът е спрян.' };

function prompt(what) {
  return `Ти си брояч за складова инвентаризация. Преброй ${what ? `всеки отделен обект от вида: "${what.slice(0, 120)}"` : 'всеки отделен екземпляр от основния повтарящ се артикул'} на снимката. Брой всеки видим екземпляр точно веднъж, включително частично видимите по краищата. Не брой отражения, сенки или различни артикули.
За всеки обект дай центъра му като координати от 0 до 1 (x отляво надясно, y отгоре надолу). Отбележи с u:1 обектите, за които не си сигурен.
Върни САМО JSON: {"item":"кратко име на български","count":число,"confidence":0-1,"points":[{"x":0.1,"y":0.2,"u":0}],"note":"кратка забележка на български или празно"}. Дължината на points трябва да е равна на count.`;
}

export default async (req) => {
  // APK-то вика сървъра от друг адрес (https://localhost), затова е нужен CORS.
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Само POST.' });
  let body;
  try { body = await req.json(); } catch (e) { return json(400, { error: 'Невалидна заявка.' }); }
  const { license, item, image } = body || {};

  const lic = await checkServerLicense(license);
  if (!lic.ok) return json(403, { error: REASON[lic.reason] || 'Невалиден лиценз.', reason: lic.reason });

  if (typeof image !== 'string' || image.length < 100) return json(400, { error: 'Липсва снимка.' });
  if (image.length > 7_000_000) return json(413, { error: 'Снимката е твърде голяма.' });

  const got = await askClaude(image, prompt(typeof item === 'string' ? item : ''));
  if (got.error) return json(got.status, { error: got.error });
  try {
    const out = got.out;
    return json(200, {
      item: String(out.item || ''), count: +out.count || 0, confidence: +out.confidence || 0, note: String(out.note || ''),
      points: (Array.isArray(out.points) ? out.points : []).slice(0, 500).map((p) => ({ x: +p.x, y: +p.y, u: p.u ? 1 : 0 })),
    });
  } catch (e) {
    return json(502, { error: 'AI върна неразбираем отговор. Опитай пак.' });
  }
};

export const config = { path: '/api/count' };
