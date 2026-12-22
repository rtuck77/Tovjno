// Записът на устройството. Всяко събитие носи отпечатък на предишното: изтрит или сменен запис си личи.
let db;
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
export async function open() {
  const r = indexedDB.open('barzo-broene', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('sessions', { keyPath: 'id' }); r.result.createObjectStore('events', { keyPath: ['sid', 'n'] }); };
  db = await req(r);
  navigator.storage?.persist?.().catch(() => {});
}
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const body = ({ h, sid, ...e }) => JSON.stringify(e);
const tx = (mode) => db.transaction(['sessions', 'events'], mode, { durability: 'strict' });
const done = (t) => new Promise((ok, no) => { t.oncomplete = ok; t.onabort = t.onerror = () => no(t.error ?? new Error('Записът е прекъснат')); });

export const sessions = async () => (await req(tx('readonly').objectStore('sessions').getAll())).sort((a, b) => b.start - a.start);
export async function create() { const s = { id: crypto.randomUUID(), start: Date.now() }, t = tx('readwrite'); t.objectStore('sessions').add(s); await done(t); return s; }
export async function patch(s) { const t = tx('readwrite'); t.objectStore('sessions').put(s); await done(t); }
export async function remove(id) { const t = tx('readwrite'); t.objectStore('sessions').delete(id); t.objectStore('events').delete(IDBKeyRange.bound([id, 0], [id, Infinity])); await done(t); }
// add, а не put: ако номерът вече съществува, записът се отказва.
export async function append(sid, ev, prev) { const h = await hash((prev ?? sid) + body(ev)), t = tx('readwrite'); t.objectStore('events').add({ ...ev, sid, h }); await done(t); return h; }
export async function load(sid) {
  const rows = await req(tx('readonly').objectStore('events').getAll(IDBKeyRange.bound([sid, 0], [sid, Infinity])));
  let prev = sid, bad = null;
  for (const r of rows) { const h = await hash(prev + body(r)); if (h !== r.h && bad == null) bad = r.n; prev = r.h; }
  return { evs: rows.map(({ h, sid: _, ...e }) => e), last: rows.at(-1)?.h ?? null, bad };
}
