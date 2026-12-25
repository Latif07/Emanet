/* What the printed ŞYK report needs besides the minute: the roster (admins only) and the logo. */
import { fail, json, log, orgOf } from './util.js';

export const ROSTER_MAX = 60;
const LOGO_MAX = 300 * 1024;

/** Rows of {title, name} (and mark, for the attendance of a minute). Refuses instead of cutting. */
export function rosterRows(value, withMark) {
  if (!Array.isArray(value) || value.length > ROSTER_MAX) fail(400, `Kişi listesi en fazla ${ROSTER_MAX} satır olabilir.`);
  return value.map((r) => {
    const title = String(r?.title ?? '').trim(), name = String(r?.name ?? '').trim();
    if ((!title && !name) || title.length > 80 || name.length > 80) fail(400, 'Ad soyad yazın (ad ve görev en fazla 80 karakter).');
    return withMark ? { title, name, mark: ['y', 'n'].includes(r.mark) ? r.mark : '' } : { title, name };
  });
}

// two people written on one line: "İsmail, Latif", "Ali ve Veli", "Ali / Veli"
const SEVERAL = /[,;/&+\n]|\sve\s/i;
const fold = (s) => s.normalize('NFC').toLocaleLowerCase('tr').replace(/\s+/g, ' ');

/**
 * Every row is one person, once. Rows saved before this rule are let through unchanged,
 * so that the list can still be repaired one row at a time.
 */
function checkPeople(rows, old) {
  const kept = old.map((r) => JSON.stringify([r.title, r.name]));
  for (const r of rows) {
    const i = kept.indexOf(JSON.stringify([r.title, r.name]));
    if (i >= 0) { kept.splice(i, 1); continue; }
    if (!r.name) fail(400, 'Ad soyad yazın.');
    if (SEVERAL.test(r.name)) fail(400, 'Her satıra tek kişi yazın.');
    if (rows.filter((x) => fold(x.name) === fold(r.name)).length > 1) fail(400, `${r.name} listede zaten var.`);
  }
}

const stored = async (env) => (await env.DB.prepare('SELECT title,name FROM roster WHERE org_id=? ORDER BY pos').bind(orgOf(env)).all()).results;
export async function getRoster(env) {
  return json({ rows: await stored(env) });
}
/** The whole list is replaced; its order is the order of the report. */
export async function saveRoster(env, me, b) {
  const rows = rosterRows(b.rows, false);
  checkPeople(rows, await stored(env));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM roster WHERE org_id=?').bind(orgOf(env)),
    env.DB.prepare("INSERT INTO roster(org_id,pos,title,name) SELECT ?1, key, value->>'title', value->>'name' FROM json_each(?2)").bind(orgOf(env), JSON.stringify(rows)),
    log(env, me, 'kişi listesini değiştirdi', { detail: `${rows.length} kişi` }),
  ]);
  return json({ ok: true });
}

// The type is read from the file itself, never taken from the request. No SVG: it can carry script.
const imageType = (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v) ? 'image/png'
  : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : null;

export async function getLogo(env) {
  const o = await env.DB.prepare('SELECT mime,data FROM logo WHERE org_id=?').bind(orgOf(env)).first();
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
    env.DB.prepare('INSERT INTO logo(org_id,mime,data) VALUES(?3,?1,?2) ON CONFLICT(org_id) DO UPDATE SET mime=?1, data=?2').bind(mime, data, orgOf(env)),
    log(env, me, 'rapor logosunu değiştirdi'),
  ]);
  return json({ ok: true });
}
export async function deleteLogo(env, me) {
  await env.DB.batch([env.DB.prepare('DELETE FROM logo WHERE org_id=?').bind(orgOf(env)), log(env, me, 'rapor logosunu kaldırdı')]);
  return json({ ok: true });
}
