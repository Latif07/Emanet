const enc = new TextEncoder();
const dec = new TextDecoder();

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
export const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };
export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const randomHex = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

export async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
export function sameText(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const aes = async (secret) =>
  crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode('aes:' + secret)), 'AES-GCM', false, ['encrypt', 'decrypt']);
export async function seal(secret, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(secret), enc.encode(text));
  return b64(iv) + '.' + b64(data);
}
export async function unseal(secret, sealed) {
  const [iv, data] = sealed.split('.');
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aes(secret), unb64(data)));
}

/** Yerel saate göre parçalar: {y,m,d,h} */
export function localParts(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute, second: +p.second };
}
/** Geçmişteki en son akşam 20:00 anı (yaz/kış saati dahil). */
export function lastEvening(now, tz) {
  const target = localParts(now, tz);
  let t = now - (target.hour * 3600 + target.minute * 60 + target.second) * 1000 + 20 * 3600e3;
  if (target.hour < 20) t -= 24 * 3600e3;
  t += (20 - localParts(t, tz).hour) * 3600e3; // saat değişim günü düzeltmesi
  return Math.floor(t / 1000) * 1000;
}

export const cleanName = (s) => {
  const n = String(s ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f/\\]/g, ' ').trim().slice(0, 180);
  return n || 'dosya';
};
export const text = (s, max) => String(s ?? '').trim().slice(0, max);

/**
 * The organisation a request (or cleanup step) acts for. Signed-in requests run on an env scoped to it;
 * anything that reaches organisation data without one is a bug and stops here.
 */
export const orgOf = (env) => env.ORG || fail(500, 'Kurum belirlenemedi.');
export const forOrg = (env, org) => ({ ...env, ORG: org });

/** Audit log statement; the caller runs it or puts it in a batch. */
export const log = (env, user, action, { file, unit, detail = '' } = {}) =>
  env.DB.prepare('INSERT INTO log(org_id,at,user_id,user_name,action,file_id,unit_id,detail) VALUES(?,?,?,?,?,?,?,?)')
    .bind(orgOf(env), Date.now(), user?.id ?? null, user?.name ?? 'Sistem', action, file?.id ?? null, unit ?? file?.unit_id ?? null, detail || file?.name || '');
