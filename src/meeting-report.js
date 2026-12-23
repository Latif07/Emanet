/* What the printed ŞYK report needs besides the minute: the roster (admins only) and the logo. */
import { fail, json, log } from './util.js';

export const ROSTER_MAX = 60;
const LOGO_MAX = 300 * 1024;

/** Rows of {title, name} (and mark, for the attendance of a minute). Refuses instead of cutting. */
export function rosterRows(value, withMark) {
  if (!Array.isArray(value) || value.length > ROSTER_MAX) fail(400, `Görev listesi en fazla ${ROSTER_MAX} satır olabilir.`);
  return value.map((r) => {
    const title = String(r?.title ?? '').trim(), name = String(r?.name ?? '').trim();
    if (!title || title.length > 80 || name.length > 80) fail(400, 'Görev yazın (görev ve ad en fazla 80 karakter).');
    return withMark ? { title, name, mark: ['y', 'n'].includes(r.mark) ? r.mark : '' } : { title, name };
  });
}

export async function getRoster(env) {
  return json({ rows: (await env.DB.prepare('SELECT title,name FROM roster ORDER BY pos').all()).results });
}
/** The whole list is replaced; its order is the order of the report. */
export async function saveRoster(env, me, b) {
  const rows = rosterRows(b.rows, false);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM roster'),
    env.DB.prepare("INSERT INTO roster(pos,title,name) SELECT key, value->>'title', value->>'name' FROM json_each(?)").bind(JSON.stringify(rows)),
    log(env, me, 'görev listesini değiştirdi', { detail: `${rows.length} görev` }),
  ]);
  return json({ ok: true });
}

// The type is read from the file itself, never taken from the request. No SVG: it can carry script.
const imageType = (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v) ? 'image/png'
  : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : null;

export async function getLogo(env) {
  const o = await env.DB.prepare('SELECT mime,data FROM logo WHERE id=1').first();
  // 204 rather than 404: having no logo is normal
  if (!o) return new Response(null, { status: 204 });
  return new Response(new Uint8Array(o.data), { headers: { 'content-type': o.mime, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' } });
}
export async function saveLogo(env, me, req) {
  const big = 'Logo en fazla 300 KB olabilir.';
  if (!(+req.headers.get('content-length') <= LOGO_MAX)) fail(413, big);
  const data = await req.arrayBuffer();
  if (data.byteLength > LOGO_MAX) fail(413, big);
  const mime = imageType(new Uint8Array(data)) || fail(400, 'Logo PNG veya JPEG olmalı.');
  await env.DB.batch([
    env.DB.prepare('INSERT INTO logo(id,mime,data) VALUES(1,?1,?2) ON CONFLICT(id) DO UPDATE SET mime=?1, data=?2').bind(mime, data),
    log(env, me, 'rapor logosunu değiştirdi'),
  ]);
  return json({ ok: true });
}
export async function deleteLogo(env, me) {
  await env.DB.batch([env.DB.prepare('DELETE FROM logo'), log(env, me, 'rapor logosunu kaldırdı')]);
  return json({ ok: true });
}
