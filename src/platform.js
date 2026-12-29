/*
 * For the owner of the installation: the list of organisations, password reset links for their
 * administrators, suspending and deleting. Nothing of an organisation's content is readable here.
 */
import { fail, forOrg, json, log, randomHex, sha256 } from './util.js';

const DAY = 86400e3;
/** A suspended organisation can be deleted only after this long, so that a slip can be undone. */
const GRACE_DAYS = 30;

async function orgs(env) {
  const [list, admins] = await env.DB.batch([
    env.DB.prepare('SELECT id,name,kind,suspended_at FROM orgs ORDER BY id'),
    env.DB.prepare("SELECT id,org_id,name,username FROM users WHERE role='admin' AND active=1 ORDER BY id"),
  ]);
  return json({
    orgs: list.results.map((o) => ({
      id: o.id, name: o.name, kind: o.kind, suspended: !!o.suspended_at,
      deletable: !!o.suspended_at && o.suspended_at <= Date.now() - GRACE_DAYS * DAY,
      admins: admins.results.filter((u) => u.org_id === o.id).map(({ id, name, username }) => ({ id, name, username })),
    })),
  });
}

async function resetLink(env, me, userId) {
  const u = await env.DB.prepare("SELECT id,org_id,name FROM users WHERE id=? AND role='admin' AND active=1").bind(userId).first() || fail(404, 'Yönetici bulunamadı.');
  const token = randomHex();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM resets WHERE user_id=?').bind(u.id),
    env.DB.prepare('INSERT INTO resets(hash,user_id,expires) VALUES(?,?,?)').bind(await sha256(token), u.id, Date.now() + DAY),
    // written into that organisation's own log, where its administrators can see it
    log(forOrg(env, u.org_id), me, 'şifre sıfırlama bağlantısı oluşturdu', { detail: u.name }),
  ]);
  return json({ token });
}

const other = async (env, me, id) => {
  if (id === me.org_id) fail(400, 'Kendi kurumunuzda bunu yapamazsınız.');
  return await env.DB.prepare('SELECT * FROM orgs WHERE id=?').bind(id).first() || fail(404, 'Kurum bulunamadı.');
};

async function suspend(env, me, id, on) {
  await other(env, me, id);
  await env.DB.batch([
    env.DB.prepare('UPDATE orgs SET resumed_at=CASE WHEN ?1=0 AND suspended_at IS NOT NULL THEN ?2 ELSE resumed_at END, suspended_at=CASE WHEN ?1 THEN COALESCE(suspended_at,?2) END WHERE id=?3').bind(on ? 1 : 0, Date.now(), id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE org_id=?)').bind(id),
    log(forOrg(env, id), me, on ? 'kurumu durdurdu' : 'kurumu yeniden açtı'),
  ]);
  return json({ ok: true });
}

/** Removes every row of the organisation. Its files stay in its own Google Drive. */
async function remove(env, me, id) {
  const o = await other(env, me, id);
  if (!o.suspended_at || o.suspended_at > Date.now() - GRACE_DAYS * DAY) fail(409, `Önce kurumu durdurun; ${GRACE_DAYS} gün sonra silinebilir.`);
  const users = 'SELECT id FROM users WHERE org_id=?';
  await env.DB.batch([
    `DELETE FROM decisions WHERE minute_id IN (SELECT id FROM minutes WHERE org_id=?)`,
    'DELETE FROM minutes WHERE org_id=?',
    'DELETE FROM decision_seq WHERE org_id=?',
    'DELETE FROM thumbs WHERE file_id IN (SELECT id FROM files WHERE org_id=?)',
    'DELETE FROM files WHERE org_id=?',
    `DELETE FROM sessions WHERE user_id IN (${users})`,
    `DELETE FROM resets WHERE user_id IN (${users})`,
    'DELETE FROM users WHERE org_id=?',
    'DELETE FROM units WHERE org_id=?',
    'DELETE FROM roster WHERE org_id=?',
    'DELETE FROM logo WHERE org_id=?',
    'DELETE FROM org_settings WHERE org_id=?',
    'DELETE FROM log WHERE org_id=?',
    'DELETE FROM orgs WHERE id=?',
  ].map((q) => env.DB.prepare(q).bind(id)));
  await log(env, me, 'kurumu sildi', { detail: o.name }).run();
  return json({ ok: true });
}

/** Reached through /api/admin/platform/; `env` is the owner's organisation. */
export async function platformRoute(env, me, method, path, b) {
  if (!me.owner) fail(403, 'Yetkiniz yok.');
  let x;
  if (method === 'GET' && path === '/orgs') return orgs(env);
  if (method === 'POST' && (x = /^\/reset\/(\d+)$/.exec(path))) return resetLink(env, me, +x[1]);
  if (method === 'POST' && (x = /^\/orgs\/(\d+)\/suspend$/.exec(path))) return suspend(env, me, +x[1], b.on === true);
  if (method === 'POST' && (x = /^\/orgs\/(\d+)\/delete$/.exec(path))) return remove(env, me, +x[1]);
  return fail(404, 'Bulunamadı.');
}
