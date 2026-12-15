// Проверка на лиценз: ECDSA P-256 / SHA-256. Работи в браузъра и в Node 18+ (сървърната функция).
// Формат на лиценза: base64url(JSON) + "." + base64url(подпис, 64 байта)
// JSON: { "id": "L-...", "org": "Име на клиента", "exp": "2027-01-31", "seats": 1 }

const b64u = {
  enc: (buf) => {
    let s = '';
    new Uint8Array(buf).forEach((b) => (s += String.fromCharCode(b)));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec: (str) => {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  },
};
export { b64u };

const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const SIG = { name: 'ECDSA', hash: 'SHA-256' };

// Връща { ok, reason, data }. reason: 'format' | 'signature' | 'expired' | 'revoked'
export async function verifyLicense(lic, publicJwk, today = new Date()) {
  try {
    const [p, s] = String(lic || '').trim().split('.');
    if (!p || !s) return { ok: false, reason: 'format' };
    const key = await crypto.subtle.importKey('jwk', publicJwk, ALG, false, ['verify']);
    const good = await crypto.subtle.verify(SIG, key, b64u.dec(s), new TextEncoder().encode(p));
    if (!good) return { ok: false, reason: 'signature' };
    const data = JSON.parse(new TextDecoder().decode(b64u.dec(p)));
    if (!data.id || !data.exp) return { ok: false, reason: 'format' };
    // Лицензът важи до края на деня „exp“ (UTC).
    if (today.getTime() > Date.parse(data.exp + 'T23:59:59Z')) return { ok: false, reason: 'expired', data };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, reason: 'format' };
  }
}

export async function signLicense(data, privateJwk) {
  const key = await crypto.subtle.importKey('jwk', privateJwk, ALG, false, ['sign']);
  const p = b64u.enc(new TextEncoder().encode(JSON.stringify(data)));
  const s = await crypto.subtle.sign(SIG, key, new TextEncoder().encode(p));
  return p + '.' + b64u.enc(s);
}

export async function makeKeys() {
  const k = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  return {
    publicJwk: await crypto.subtle.exportKey('jwk', k.publicKey),
    privateJwk: await crypto.subtle.exportKey('jwk', k.privateKey),
  };
}
