// POST /api/license — приложението пита дали лицензът не е спрян.
import { checkServerLicense, CORS } from './count.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  let license = '';
  try { ({ license } = await req.json()); } catch (e) {}
  const v = await checkServerLicense(license);
  return new Response(JSON.stringify({ ok: v.ok, reason: v.reason || null }), { headers: { 'content-type': 'application/json', ...CORS } });
};

export const config = { path: '/api/license' };
