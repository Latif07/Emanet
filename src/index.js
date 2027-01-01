import { HttpError, cleanName, fail, forOrg, hmac, json, lastEvening, localParts, log, randomHex, sameText, sha256, text } from './util.js';
import * as drive from './drive.js';
import { platformRoute } from './platform.js';
import { deleteLogo, getLogo, getRoster, saveLogo, saveRoster } from './meeting-report.js';
import { decisionRoute, homeCounts, minuteAdminRoute, minuteRoute, waitingMinutes } from './minutes.js';

const DAY = 86400e3;
const HIDDEN = "status NOT IN ('uploading','deleted','expired')";
// Exact types only: an XML flavoured type such as video/x+xml must never be rendered inline
const INLINE = /^(image\/(jpeg|png|gif|webp|heic|heif|avif)|video\/[\w.-]+|audio\/[\w.-]+|application\/pdf)$/;

/* ---------- oturum ---------- */
const cookieOf = (req) => /(?:^|;\s*)emanet=([a-f0-9]{64})/.exec(req.headers.get('cookie') || '')?.[1];
const cookie = (url, value, age) => `emanet=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${url.protocol === 'https:' ? '; Secure' : ''}`;

async function currentUser(env, req) {
  const c = cookieOf(req);
  if (!c) return null;
  return env.DB.prepare(`SELECT u.id,u.username,u.name,u.title,u.role,u.unit_id,u.must_change,u.org_id,u.owner,n.name unit_name
    FROM sessions s JOIN users u ON u.id=s.user_id JOIN orgs o ON o.id=u.org_id LEFT JOIN units n ON n.id=u.unit_id
    WHERE s.token=? AND s.expires>? AND u.active=1 AND o.suspended_at IS NULL`).bind(await sha256(c), Date.now()).first();
}
async function startSession(env, url, userId) {
  const t = randomHex();
  await env.DB.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').bind(await sha256(t), userId, Date.now() + 60 * DAY).run();
  return cookie(url, t, 60 * 86400);
}
// Tarayıcı şifreyi 210.000 turluk PBKDF2 ile türetip gönderir (Workers ücretsiz planı 10 ms CPU verir).
// Sunucu onu tuz ve gizli anahtarla tekrar özetler; ham şifre hiç gelmez, veritabanı tek başına işe yaramaz.
const passOf = (env, salt, key) => hmac(env.APP_SECRET, `${salt}:${key}`);
const needKey = (k) => (/^[a-f0-9]{64}$/.test(k || '') ? k : fail(400, 'Şifre okunamadı.'));
const needUsername = (u) => {
  const v = String(u || '').trim().toLowerCase();
  return /^[a-z0-9._-]{3,30}$/.test(v) ? v : fail(400, 'Kullanıcı adı 3-30 karakter olmalı; Türkçe harf ve boşluk olmamalı.');
};

async function login(env, req, url, b) {
  const username = String(b.username || '').trim().toLowerCase().slice(0, 40);
  const ip = req.headers.get('cf-connecting-ip') || 'yerel';
  const since = Date.now() - 15 * 60e3;
  const keys = [`u:${username}:${ip}`, `ip:${ip}`];
  const [a, c] = await env.DB.batch(keys.map((k) => env.DB.prepare('SELECT COUNT(*) n FROM login_fails WHERE key=? AND at>?').bind(k, since)));
  if (a.results[0].n >= 6 || c.results[0].n >= 40) fail(429, 'Çok fazla hatalı deneme. 15 dakika sonra tekrar deneyin.');
  const u = await env.DB.prepare('SELECT u.id,u.salt,u.pass,u.active,o.suspended_at FROM users u JOIN orgs o ON o.id=u.org_id WHERE u.username=?').bind(username).first();
  const got = await passOf(env, u?.salt ?? 'yok', needKey(b.key));
  if (!u || !u.active || !sameText(got, u.pass)) {
    await env.DB.batch(keys.map((k) => env.DB.prepare('INSERT INTO login_fails(key,at) VALUES(?,?)').bind(k, Date.now())));
    fail(401, 'Kullanıcı adı veya şifre yanlış.');
  }
  if (u.suspended_at) fail(403, 'Kurumunuzun hesabı durduruldu.'); // said only to someone who knows the password
  await env.DB.prepare('DELETE FROM login_fails WHERE key=?').bind(keys[0]).run();
  return json({ ok: true }, 200, { 'set-cookie': await startSession(env, url, u.id) });
}

/* ---------- organisations ---------- */
const KINDS = ['cami', 'dernek', 'kurum'];
const orgName = (b) => text(b.org, 80) || fail(400, 'Kurumun adını yazın.');
const kindOf = (b) => (KINDS.includes(b.kind) ? b.kind : 'cami');

/** A new organisation with its board unit and first administrator, against an unused invitation. */
async function join(env, url, b) {
  const hash = await sha256(String(b.invite || '')), now = Date.now();
  const bad = () => fail(403, 'Davet bağlantısı geçersiz, kullanılmış veya süresi dolmuş.');
  if (!await env.DB.prepare('SELECT 1 FROM invites WHERE hash=? AND used_at IS NULL AND expires>?').bind(hash, now).first()) bad();
  const org = orgName(b), name = text(b.name, 60) || fail(400, 'Ad soyad yazın.'), username = needUsername(b.username), key = needKey(b.key);
  if (await env.DB.prepare('SELECT 1 FROM users WHERE username=?').bind(username).first()) fail(409, 'Bu kullanıcı adı alınmış.');
  // claimed in one statement, so that two people cannot use the same invitation
  const claim = await env.DB.prepare('UPDATE invites SET used_at=? WHERE hash=? AND used_at IS NULL AND expires>?').bind(now, hash, now).run();
  if (!claim.meta.changes) bad();
  let id;
  try {
    const salt = randomHex(16), pass = await passOf(env, salt, key);
    id = (await env.DB.prepare('INSERT INTO orgs(name,kind,created_at) VALUES(?,?,?) RETURNING id').bind(org, kindOf(b), now).first()).id;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO units(org_id,name,board) VALUES(?,'Yönetim Kurulu',1)").bind(id),
      env.DB.prepare("INSERT INTO users(org_id,username,name,title,role,salt,pass,must_change,created_at) VALUES(?,?,?,'Yönetici','admin',?,?,0,?)").bind(id, username, name, salt, pass, now),
    ]);
  } catch (e) { // e.g. the username was taken meanwhile: no empty organisation stays, and the link works again
    await env.DB.batch([env.DB.prepare('DELETE FROM orgs WHERE id=?').bind(id ?? 0), env.DB.prepare('UPDATE invites SET used_at=NULL WHERE hash=?').bind(hash)]);
    throw e;
  }
  const u = await env.DB.prepare('SELECT id FROM users WHERE username=?').bind(username).first();
  return json({ ok: true }, 200, { 'set-cookie': await startSession(env, url, u.id) });
}

/** A reset link names its account, so that the browser can derive the new password; then it sets it once. */
async function reset(env, url, b, path) {
  const hash = await sha256(String(b.token || '')), now = Date.now();
  const bad = () => fail(403, 'Sıfırlama bağlantısı geçersiz, kullanılmış veya süresi dolmuş.');
  const r = await env.DB.prepare(`SELECT u.id,u.username,u.name,u.org_id FROM resets r JOIN users u ON u.id=r.user_id JOIN orgs o ON o.id=u.org_id
    WHERE r.hash=? AND r.used_at IS NULL AND r.expires>? AND u.active=1 AND o.suspended_at IS NULL`).bind(hash, now).first() || bad();
  if (path === '/reset/info') return json({ username: r.username, name: r.name });
  const salt = randomHex(16), pass = await passOf(env, salt, needKey(b.key));
  const claim = await env.DB.prepare('UPDATE resets SET used_at=? WHERE hash=? AND used_at IS NULL').bind(now, hash).run();
  if (!claim.meta.changes) bad();
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET salt=?,pass=?,must_change=0 WHERE id=?').bind(salt, pass, r.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(r.id),
    log(forOrg(env, r.org_id), r, 'şifresini bağlantıyla yeniledi'),
  ]);
  return json({ ok: true }, 200, { 'set-cookie': await startSession(env, url, r.id) });
}

/** For the owner of the installation: a link that lets one new organisation in. */
async function invite(env, me) {
  if (!me.owner) fail(403, 'Yetkiniz yok.');
  const token = randomHex(), now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO invites(hash,created_at,expires) VALUES(?,?,?)').bind(await sha256(token), now, now + 7 * DAY),
    log(env, me, 'kurum daveti oluşturdu'),
  ]);
  return json({ token });
}

async function saveOrg(env, me, b) {
  // absent is not the same as empty: the setup wizard sends neither label
  const board = b.board === undefined ? null : text(b.board, 20) || fail(400, 'Kurulun kısa adını yazın.');
  const lesson = b.lesson === undefined ? null : text(b.lesson, 30);
  await env.DB.batch([
    env.DB.prepare('UPDATE orgs SET name=?, kind=?, setup_done=MAX(setup_done,?), board_label=COALESCE(?,board_label), lesson_label=COALESCE(?,lesson_label) WHERE id=?')
      .bind(orgName(b), kindOf(b), b.setupDone === true ? 1 : 0, board, lesson, env.ORG),
    log(env, me, 'kurum bilgisini düzenledi', { detail: text(b.org, 80) }),
  ]);
  return json({ ok: true });
}

/* ---------- units ---------- */
// The board is a unit for minutes only. `board` is read from SELECT * so that the files side keeps
// working on a database that has not had migration 0004 applied yet.
async function openUnit(env, id) {
  const u = await env.DB.prepare('SELECT * FROM units WHERE id=? AND org_id=? AND active=1').bind(id || 0, env.ORG).first();
  return u && !u.board ? u : null;
}

/* ---------- dosyalar ---------- */
const FILE_SELECT = `SELECT f.*, u.name user_name, n.name unit_name, d.name decided_name, x.name deleted_name
  FROM files f JOIN users u ON u.id=f.user_id JOIN units n ON n.id=f.unit_id
  LEFT JOIN users d ON d.id=f.decided_by LEFT JOIN users x ON x.id=f.deleted_by`;
const keepMs = (env) => +env.KEEP_DAYS * DAY;
const view = (env, f) => ({
  id: f.id, name: f.name, mime: f.mime, size: f.size, note: f.note, date: f.event_date, status: f.status, thumb: !!f.has_thumb,
  unit: f.unit_name, user: f.user_name, userId: f.user_id, at: f.created_at, reason: f.reject_reason,
  decidedBy: f.decided_name, decidedAt: f.decided_at, deletedBy: f.deleted_name, deletedAt: f.deleted_at,
  replaces: !!f.replaces_id,
  expires: f.status === 'pending' ? f.created_at + keepMs(env) : f.status === 'deleted' ? (f.in_waiting ? f.created_at : f.deleted_at) + keepMs(env) : null,
});
async function fileFor(env, user, id) {
  const f = await env.DB.prepare(`${FILE_SELECT} WHERE f.id=? AND f.org_id=?`).bind(id, env.ORG).first();
  // Başka birimin dosyası "yok" görünür.
  if (!f || (user.role !== 'admin' && f.unit_id !== user.unit_id)) fail(404, 'Dosya bulunamadı.');
  return f;
}
const own = async (env, user, id) => {
  const f = await fileFor(env, user, id);
  return f.user_id === user.id && f.status === 'uploading' ? f : fail(409, 'Bu yükleme artık açık değil.');
};

const describe = (f, extra) => {
  const when = new Date(f.created_at).toISOString().slice(0, 10);
  return [f.note, `Yükleyen: ${f.user_name} (${f.unit_name}), ${when}`, extra].filter(Boolean).join('\n');
};

/**
 * Where an unfinished upload stands. Opens a new Drive session when there is none or it died.
 * The returned URL lets its holder write this one file, so it goes to the uploader only.
 */
async function resumeState(env, origin, f) {
  if (f.drive_session) {
    const p = await drive.sessionStatus(f.drive_session, f.size);
    if (!p.lost) return { id: f.id, url: f.drive_session, offset: p.done ? f.size : p.offset, done: p.done };
  }
  if (await drive.findUpload(env, f)) return { id: f.id, url: null, offset: f.size, done: true };
  const s = await drive.startUpload(env, f, origin, describe(f));
  await env.DB.prepare("UPDATE files SET drive_session=?, drive_parent=? WHERE id=? AND status='uploading'").bind(s.url, s.parent, f.id).run();
  return { id: f.id, url: s.url, offset: 0, done: false };
}

async function initUpload(env, user, url, b) {
  const size = Number(b.size);
  if (!Number.isSafeInteger(size) || size <= 0) fail(400, 'Dosya boş görünüyor.');
  if (size > +env.MAX_FILE_MB * 1048576) fail(413, `Dosya çok büyük. En fazla ${env.MAX_FILE_MB} MB yüklenebilir.`);
  if (!/^[a-f0-9]{64}$/.test(b.hash || '')) fail(400, 'Dosya okunamadı.');
  const unitId = user.role === 'admin' ? Number(b.unit) : user.unit_id;
  const unit = await openUnit(env, unitId);
  if (!unit) fail(400, 'Birim seçin.');
  const date = b.date || localParts(Date.now(), env.TIMEZONE).date;
  if (!/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) fail(400, 'Tarih geçersiz.');
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(b.mime || '') ? b.mime.toLowerCase() : 'application/octet-stream';
  if (!await drive.connected(env)) fail(409, 'Google Drive henüz bağlı değil, bu yüzden dosya yüklenemiyor. Yöneticiye haber verin.', { code: 'google' });

  // Yarım kalmış aynı yükleme varsa oradan devam
  const half = await env.DB.prepare(`${FILE_SELECT} WHERE f.user_id=? AND f.unit_id=? AND f.hash=? AND f.size=? AND f.status='uploading'`).bind(user.id, unitId, b.hash, size).first();
  if (half) return json(await resumeState(env, url.origin, half));
  const dup = await env.DB.prepare(`${FILE_SELECT} WHERE f.unit_id=? AND f.hash=? AND f.size=? AND f.status IN ('pending','transferring','approved') ORDER BY f.created_at DESC`).bind(unitId, b.hash, size).first();
  if (dup && !['keep', 'replace'].includes(b.duplicate)) fail(409, 'Bu dosya daha önce yüklenmiş.', { duplicate: { ...view(env, dup), canReplace: canDelete(user, dup) } });
  const replaces = dup && b.duplicate === 'replace' ? (canDelete(user, dup) ? dup.id : fail(403, 'Başkasının dosyasını değiştiremezsiniz.')) : null;

  const { used } = await env.DB.prepare('SELECT COALESCE(SUM(size),0) used FROM files WHERE org_id=? AND in_waiting=1').bind(env.ORG).first();
  if (used + size > +env.MAX_WAITING_MB * 1048576) fail(507, 'Bekleme alanı dolu. Yönetici bekleyen dosyaları onaylayınca yer açılır.');
  const free = await drive.freeSpace(env);
  if (free !== null && size > free) fail(507, "Google Drive'da yeterli yer yok. Yöneticiye haber verin.");

  const f = { id: crypto.randomUUID(), name: cleanName(b.name), mime, size, note: text(b.note, 300), user_name: user.name, unit_name: unit.name, created_at: Date.now() };
  const s = await drive.startUpload(env, f, url.origin, describe(f));
  await env.DB.prepare(`INSERT INTO files(org_id,id,unit_id,user_id,name,mime,size,hash,note,event_date,status,drive_session,drive_parent,replaces_id,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,'uploading',?,?,?,?)`)
    .bind(env.ORG, f.id, unitId, user.id, f.name, mime, size, b.hash, f.note, date, s.url, s.parent, replaces, f.created_at).run();
  return json({ id: f.id, url: s.url, offset: 0, done: false });
}

/** Marks an upload pending, only after Drive itself confirms what landed. Nothing from the client is trusted here. */
async function complete(env, user, id) {
  const f = await fileFor(env, user, id);
  if (f.user_id !== user.id) fail(404, 'Dosya bulunamadı.');
  if (f.status === 'pending') return json({ ok: true }); // yanıt yolda kaybolduysa tekrar çağrı zararsız
  if (f.status !== 'uploading') fail(409, 'Bu yükleme artık açık değil.');
  const p = f.drive_session ? await drive.sessionStatus(f.drive_session, f.size) : { lost: true };
  const driveId = p.done ? p.driveId : p.lost ? await drive.findUpload(env, f) : null;
  if (!driveId) fail(409, 'Yükleme tamamlanmadı. Tekrar deneyin.', { code: 'missing' });
  const meta = await drive.metadata(env, driveId);
  const ours = meta?.appProperties?.emanetId === f.id;
  if (!ours || meta.trashed || Number(meta.size) !== f.size || !meta.parents?.includes(f.drive_parent)) {
    if (ours) await drive.setTrashed(env, driveId, true);
    await env.DB.prepare("UPDATE files SET drive_session=NULL WHERE id=? AND status='uploading'").bind(id).run();
    fail(409, 'Yükleme doğrulanamadı. Tekrar deneyin.', { code: 'verify' });
  }
  const r = await env.DB.prepare("UPDATE files SET status='pending', created_at=?, drive_id=?, drive_session=NULL WHERE id=? AND status='uploading'").bind(Date.now(), driveId, id).run();
  if (r.meta.changes) await log(env, user, 'yükledi', { file: f }).run();
  return json({ ok: true });
}

async function listFiles(env, user, q) {
  const w = [], a = [];
  const add = (sql, ...v) => { w.push(sql); a.push(...v); };
  add('f.org_id=?', env.ORG);
  if (user.role !== 'admin') add('f.unit_id=?', user.unit_id);
  else if (q.get('unit')) add('f.unit_id=?', +q.get('unit'));
  const s = q.get('status');
  if (s === 'waiting') w.push("f.status IN ('pending','transferring')");
  else if (s === 'trash') add("f.status='deleted' AND (f.in_waiting=1 OR f.deleted_at>?)", Date.now() - keepMs(env));
  else w.push('f.' + HIDDEN);
  if (/^\d{4}$/.test(q.get('year') || '')) add('substr(f.event_date,1,4)=?', q.get('year'));
  if (q.get('q')) { const like = `%${text(q.get('q'), 60).replace(/[\\%_]/g, '\\$&')}%`; add("(f.name LIKE ? ESCAPE '\\' OR f.note LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')", like, like, like); }
  const skip = Math.max(0, +q.get('skip') || 0);
  const { results } = await env.DB.prepare(`${FILE_SELECT} WHERE ${w.join(' AND ')} ORDER BY f.created_at ${s === 'waiting' ? 'ASC' : 'DESC'}, f.id LIMIT 61 OFFSET ?`).bind(...a, skip).all();
  return json({ files: results.slice(0, 60).map((f) => ({ ...view(env, f), canDelete: canDelete(user, f) })), more: results.length > 60 });
}

function parseRange(h, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(h || '');
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? +m[1] : Math.max(0, size - +m[2]);
  const end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  return start <= end ? { start, end } : 'bad';
}
async function content(env, user, req, id, download) {
  const f = await fileFor(env, user, id);
  const range = parseRange(req.headers.get('range'), f.size);
  if (range === 'bad') return new Response(null, { status: 416, headers: { 'content-range': `bytes */${f.size}` } });
  const from = range ? range.start : 0, to = range ? range.end : f.size - 1;
  const stored = f.drive_id && (f.status === 'approved' || (['pending', 'transferring', 'deleted'].includes(f.status) && f.in_waiting));
  if (!stored) fail(404, 'Dosya artık saklanmıyor.');
  const r = await drive.api(env, `/drive/v3/files/${f.drive_id}?alt=media`, range ? { headers: { range: `bytes=${from}-${to}` } } : {});
  if (r.status === 404) fail(404, "Dosya Drive'da bulunamadı. Doğrudan Drive'dan silinmiş olabilir.");
  if (!r.ok) fail(502, 'Dosya Drive\'dan açılamadı.');
  const body = r.body;
  const inline = !download && INLINE.test(f.mime);
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      'content-type': inline ? f.mime : 'application/octet-stream',
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`,
      'content-length': String(to - from + 1), 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff',
      ...(range ? { 'content-range': `bytes ${from}-${to}/${f.size}` } : {}),
    },
  });
}

/* ---------- onay ---------- */
async function approve(env, user, id) {
  const f = await fileFor(env, user, id);
  if (f.status === 'approved') return json({ done: true });
  if (!['pending', 'transferring'].includes(f.status)) fail(409, 'Bu dosya artık onay beklemiyor.');
  if (f.status === 'pending') { // claim it, so that a delete or reject cannot slip in during the move
    const c = await env.DB.prepare("UPDATE files SET status='transferring' WHERE id=? AND status='pending'").bind(id).run();
    if (!c.meta.changes) fail(409, 'Dosyanın durumu değişmiş. Sayfayı yenileyin.');
  }
  try {
    await drive.archive(env, f, f.unit_name, describe(f, `Onaylayan: ${user.name}`));
  } catch (e) {
    await env.DB.prepare("UPDATE files SET status='pending' WHERE id=? AND status='transferring'").bind(id).run();
    throw e;
  }
  const won = await env.DB.prepare("UPDATE files SET status='approved', in_waiting=0, decided_by=?, decided_at=? WHERE id=? AND status IN ('pending','transferring')").bind(user.id, Date.now(), id).run();
  if (won.meta.changes) {
    await log(env, user, 'onayladı', { file: f }).run();
    if (f.replaces_id) {
      const old = await env.DB.prepare(`${FILE_SELECT} WHERE f.id=? AND f.org_id=?`).bind(f.replaces_id, env.ORG).first();
      if (old && ['pending', 'approved'].includes(old.status)) {
        // Yeni dosya güvende; eskisi silinemezse kayıtta görünsün, onay bozulmasın.
        await trash(env, user, old, 'yenisiyle değiştirildi').catch((e) => log(env, user, 'eskisini silemedi', { file: old, detail: `${old.name}: ${e.message}` }).run());
      }
    }
  }
  return json({ done: true });
}

async function reject(env, user, id, reason) {
  const f = await fileFor(env, user, id);
  const r = await env.DB.prepare("UPDATE files SET status='rejected', reject_reason=?, decided_by=?, decided_at=?, has_thumb=0 WHERE id=? AND status='pending'").bind(text(reason, 300), user.id, Date.now(), id).run();
  if (!r.meta.changes) fail(409, 'Bu dosya artık onay beklemiyor.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM thumbs WHERE file_id=?').bind(id),
    log(env, user, 'geri çevirdi', { file: f, detail: f.name + (reason ? `: ${text(reason, 300)}` : '') }),
  ]);
  // The decision stands even if Drive is unreachable; the scheduled run retries while in_waiting=1.
  await discard(env, f).catch((e) => console.error('discard', f.id, e.message));
  return json({ ok: true });
}

/** Sends whatever a dead record left in "Bekleyen" to the Drive trash. */
async function discard(env, f) {
  let driveId = f.drive_id;
  if (!driveId) {
    const p = f.drive_session ? await drive.sessionStatus(f.drive_session, f.size) : { lost: true };
    if (p.done) driveId = p.driveId;
    else if (p.lost) driveId = f.drive_parent ? await drive.findUpload(env, f) : null;
    else await drive.cancelSession(f.drive_session);
  }
  if (driveId) await drive.setTrashed(env, driveId, true);
  await env.DB.prepare('UPDATE files SET in_waiting=0, drive_session=NULL WHERE id=?').bind(f.id).run();
}

/* ---------- silme ---------- */
function canDelete(user, f) {
  return ['pending', 'approved'].includes(f.status) && (user.role === 'admin' || f.user_id === user.id);
}
async function trash(env, user, f, why = '') {
  // Database first: a file that an approval has just claimed must not be trashed under its feet.
  const r = await env.DB.prepare("UPDATE files SET status='deleted', deleted_at=?, deleted_by=? WHERE id=? AND status=?").bind(Date.now(), user.id, f.id, f.status).run();
  if (!r.meta.changes) fail(409, 'Dosyanın durumu değişmiş. Sayfayı yenileyin.');
  try {
    if (f.drive_id) await drive.setTrashed(env, f.drive_id, true);
  } catch (e) {
    await env.DB.prepare("UPDATE files SET status=?, deleted_at=NULL, deleted_by=NULL WHERE id=? AND status='deleted'").bind(f.status, f.id).run();
    throw e;
  }
  await log(env, user, 'sildi', { file: f, detail: f.name + (why ? ` (${why})` : '') }).run();
}
async function restore(env, user, id) {
  const f = await fileFor(env, user, id);
  if (f.status !== 'deleted') fail(409, 'Bu dosya çöp kutusunda değil.');
  if (!f.drive_id) fail(410, 'Dosyanın süresi dolmuş, geri alınamıyor.');
  if (!await drive.setTrashed(env, f.drive_id, false)) fail(410, 'Dosya Drive çöp kutusundan kalıcı silinmiş, geri alınamıyor.');
  await env.DB.batch([
    env.DB.prepare("UPDATE files SET status=?, deleted_at=NULL, deleted_by=NULL WHERE id=? AND status='deleted'").bind(f.in_waiting ? 'pending' : 'approved', id),
    log(env, user, 'geri aldı', { file: f }),
  ]);
  return json({ ok: true });
}

/* ---------- yönetici ---------- */
async function summary(env) {
  const until = lastEvening(Date.now(), env.TIMEZONE);
  const since = +(await drive.getSetting(env, 'summary_ack') || 0);
  const { results } = await env.DB.prepare("SELECT l.at,l.user_name user,l.detail,n.name unit FROM log l LEFT JOIN units n ON n.id=l.unit_id WHERE l.org_id=? AND l.action='sildi' AND l.at>? AND l.at<=? ORDER BY l.at DESC LIMIT 100").bind(env.ORG, since, until).all();
  return { until, items: results };
}
async function report(env, year) {
  if (!/^20\d\d$/.test(year || '')) year = localParts(Date.now(), env.TIMEZONE).date.slice(0, 4);
  const [units, counts, years] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM units WHERE org_id=? AND active=1 ORDER BY id').bind(env.ORG),
    env.DB.prepare(`SELECT unit_id, CAST(substr(event_date,6,2) AS INTEGER) m, COUNT(*) n FROM files WHERE org_id=? AND status IN ('pending','transferring','approved') AND substr(event_date,1,4)=? GROUP BY unit_id,m`).bind(env.ORG, year),
    env.DB.prepare("SELECT DISTINCT substr(event_date,1,4) y FROM files WHERE org_id=? AND " + HIDDEN + ' ORDER BY y DESC').bind(env.ORG),
  ]);
  return json({
    year, now: localParts(Date.now(), env.TIMEZONE).date, years: [...new Set([year, ...years.results.map((r) => r.y)])].sort().reverse(),
    units: units.results.filter((u) => !u.board).map((u) => ({ id: u.id, name: u.name, months: Array.from({ length: 12 }, (_, i) => counts.results.find((c) => c.unit_id === u.id && c.m === i + 1)?.n || 0) })),
  });
}
async function saveUser(env, me, id, b) {
  const name = text(b.name, 60) || fail(400, 'Ad soyad yazın.');
  const role = b.role === 'admin' ? 'admin' : 'user';
  const unit = role === 'admin' ? null : (await openUnit(env, +b.unit))?.id ?? fail(400, 'Birim seçin.');
  if (!id) {
    const username = needUsername(b.username), salt = randomHex(16);
    if (await env.DB.prepare('SELECT 1 FROM users WHERE username=?').bind(username).first()) fail(409, 'Bu kullanıcı adı alınmış.');
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users(org_id,username,name,title,role,unit_id,salt,pass,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(env.ORG, username, name, text(b.title, 60), role, unit, salt, await passOf(env, salt, needKey(b.key)), Date.now()),
      log(env, me, 'kullanıcı ekledi', { detail: `${name} (${username})` }),
    ]);
  } else {
    const target = await env.DB.prepare('SELECT owner,role FROM users WHERE id=? AND org_id=?').bind(id, env.ORG).first() || fail(404, 'Kullanıcı bulunamadı.');
    if (target.owner && id !== me.id) fail(403, 'Kurucu hesabını yalnız kendisi düzenleyebilir.');
    if (id === me.id && role !== 'admin') fail(400, 'Kendi yöneticiliğinizi kaldıramazsınız.');
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET name=?,title=?,role=?,unit_id=? WHERE id=?').bind(name, text(b.title, 60), role, unit, id),
      ...(role === target.role ? [] : [env.DB.prepare('DELETE FROM resets WHERE user_id=?').bind(id)]),
      log(env, me, 'kullanıcı düzenledi', { detail: name }),
    ]);
  }
  return json({ ok: true });
}

async function admin(env, me, req, url, path, b) {
  const m = req.method;
  let x;
  if (m === 'GET' && path === '/overview') {
    const w = await env.DB.prepare("SELECT COUNT(*) n FROM files WHERE org_id=? AND status IN ('pending','transferring')").bind(env.ORG).first();
    const s = await env.DB.prepare('SELECT COALESCE(SUM(size),0) used FROM files WHERE org_id=? AND in_waiting=1').bind(env.ORG).first();
    return json({ waiting: w.n, used: s.used, limit: +env.MAX_WAITING_MB * 1048576, google: await drive.getSetting(env, 'google_email'), summary: await summary(env), minutes: await waitingMinutes(env) });
  }
  if (m === 'POST' && path === '/summary/ack') { await drive.setSetting(env, 'summary_ack', String(Math.min(+b.until || 0, Date.now()))); return json({ ok: true }); }
  if (path === '/roster') return m === 'POST' ? saveRoster(env, me, b) : getRoster(env);
  if (path === '/logo' && m === 'POST') return saveLogo(env, me, req);
  if (path === '/logo' && m === 'DELETE') return deleteLogo(env, me);
  if (m === 'GET' && path === '/report') return report(env, url.searchParams.get('year'));
  if (m === 'GET' && path === '/log') {
    const { results } = await env.DB.prepare('SELECT l.id,l.at,l.user_name user,l.action,l.detail,n.name unit FROM log l LEFT JOIN units n ON n.id=l.unit_id WHERE l.org_id=? AND l.id<? ORDER BY l.id DESC LIMIT 80').bind(env.ORG, +url.searchParams.get('before') || Number.MAX_SAFE_INTEGER).all();
    return json({ log: results });
  }
  if (m === 'GET' && path === '/users') {
    const { results } = await env.DB.prepare('SELECT u.id,u.username,u.name,u.title,u.role,u.unit_id unitId,n.name unit,u.active FROM users u LEFT JOIN units n ON n.id=u.unit_id WHERE u.org_id=? ORDER BY u.active DESC,u.role,n.id,u.name').bind(env.ORG).all();
    return json({ users: results });
  }
  if (m === 'POST' && path === '/users') return saveUser(env, me, 0, b);
  if (m === 'POST' && (x = /^\/users\/(\d+)$/.exec(path))) return saveUser(env, me, +x[1], b);
  if (m === 'POST' && (x = /^\/users\/(\d+)\/(password|active)$/.exec(path))) {
    const id = +x[1], u = await env.DB.prepare('SELECT name,owner FROM users WHERE id=? AND org_id=?').bind(id, env.ORG).first() || fail(404, 'Kullanıcı bulunamadı.');
    if (id === me.id) fail(400, 'Bunu kendi hesabınızda yapamazsınız.');
    if (u.owner) fail(403, 'Kurucu hesabını yalnız kendisi düzenleyebilir.');
    const salt = randomHex(16);
    await env.DB.batch([
      x[2] === 'password'
        ? env.DB.prepare('UPDATE users SET salt=?,pass=?,must_change=1 WHERE id=?').bind(salt, await passOf(env, salt, needKey(b.key)), id)
        : env.DB.prepare('UPDATE users SET active=? WHERE id=?').bind(b.active ? 1 : 0, id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id),
      env.DB.prepare('DELETE FROM resets WHERE user_id=?').bind(id),
      log(env, me, x[2] === 'password' ? 'şifre sıfırladı' : b.active ? 'hesabı açtı' : 'hesabı kapattı', { detail: u.name }),
    ]);
    return json({ ok: true });
  }
  if (m === 'POST' && (x = /^\/units(?:\/(\d+))?$/.exec(path))) {
    const name = cleanName(text(b.name, 40));
    if (!text(b.name, 40)) fail(400, 'Birim adı yazın.');
    if (x[1]) {
      const unit = await env.DB.prepare('SELECT * FROM units WHERE id=? AND org_id=?').bind(+x[1], env.ORG).first() || fail(404, 'Birim bulunamadı.');
      if (unit.board) fail(403, 'Yönetim kurulu birim olarak değiştirilemez.');
    }
    const same = await env.DB.prepare('SELECT * FROM units WHERE org_id=? AND name=? AND id<>?').bind(env.ORG, name, +x[1] || 0).first();
    if (same) fail(409, same.board ? 'Bu ad yönetim kurulu için ayrılmış.' : 'Bu birim zaten var.');
    if (x[1] && b.active === false && await env.DB.prepare('SELECT 1 FROM users WHERE unit_id=? AND active=1').bind(+x[1]).first()) fail(409, 'Bu birimde açık hesap var. Önce kullanıcıları başka birime alın veya kapatın.');
    await env.DB.batch([
      x[1] ? env.DB.prepare('UPDATE units SET name=?,active=? WHERE id=?').bind(name, b.active === false ? 0 : 1, +x[1]) : env.DB.prepare('INSERT INTO units(org_id,name) VALUES(?,?)').bind(env.ORG, name),
      log(env, me, x[1] ? 'birim düzenledi' : 'birim ekledi', { detail: name }),
    ]);
    return json({ ok: true });
  }
  if (path.startsWith('/platform/')) return platformRoute(env, me, m, path.slice(9), b);
  if (m === 'POST' && path === '/org') return saveOrg(env, me, b);
  if (m === 'POST' && path === '/invites') return invite(env, me);
  if (m === 'POST' && path === '/google/start') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) fail(409, 'Google anahtarları sunucuya henüz eklenmemiş. Kurulum belgesindeki 2. adıma bakın.');
    const state = randomHex(16);
    await drive.setSetting(env, 'google_state', JSON.stringify({ state, user: me.id, exp: Date.now() + 10 * 60e3 }));
    return json({ url: drive.authUrl(env, url, state) });
  }
  if (m === 'POST' && (x = /^\/files\/([\w-]{36})\/(approve|reject|restore)$/.exec(path))) {
    return x[2] === 'approve' ? approve(env, me, x[1]) : x[2] === 'reject' ? reject(env, me, x[1], b.reason) : restore(env, me, x[1]);
  }
  if (m === 'POST' && (x = /^\/minutes\/([\w-]{36})\/(approve|reject|delete)$/.exec(path))) return minuteAdminRoute(env, me, x[1], x[2], b);
  return fail(404, 'Bulunamadı.');
}

async function route(req, env, url) {
  const path = url.pathname.slice(4), m = req.method;
  if (!env.APP_SECRET || env.APP_SECRET.length < 32) fail(500, 'Sunucuda APP_SECRET ayarlanmamış.');
  // Başka siteden gelen form/istek bu başlığı ekleyemez.
  if (m !== 'GET' && req.headers.get('x-emanet') !== '1') fail(403, 'Geçersiz istek.');
  const isJson = (req.headers.get('content-type') || '').startsWith('application/json');
  const b = m === 'POST' && isJson ? (await req.json().catch(() => null)) || {} : {};
  let x;

  if (path === '/setup') {
    const empty = !await env.DB.prepare('SELECT 1 FROM users LIMIT 1').first();
    if (m === 'GET') return json({ needed: empty });
    if (!empty) fail(409, 'Kurulum zaten yapılmış.');
    if (!env.SETUP_KEY || !sameText(await sha256(String(b.setup || '')), await sha256(env.SETUP_KEY))) fail(403, 'Kurulum anahtarı yanlış.');
    const salt = randomHex(16), username = needUsername(b.username), name = text(b.name, 60) || fail(400, 'Ad soyad yazın.');
    const u = await env.DB.prepare("INSERT INTO users(org_id,owner,username,name,title,role,salt,pass,must_change,created_at) VALUES(1,1,?,?,'Yönetici','admin',?,?,0,?) RETURNING id").bind(username, name, salt, await passOf(env, salt, needKey(b.key)), Date.now()).first();
    return json({ ok: true }, 200, { 'set-cookie': await startSession(env, url, u.id) });
  }
  if (m === 'POST' && path === '/login') return login(env, req, url, b);
  if (m === 'POST' && path === '/join') return join(env, url, b);
  if (m === 'POST' && (path === '/reset' || path === '/reset/info')) return reset(env, url, b, path);

  const me = await currentUser(env, req);
  if (!me) fail(401, 'Oturum açın.');
  env = forOrg(env, me.org_id); // from here on everything is this organisation's
  if (m === 'GET' && path === '/me') {
    const { results } = await env.DB.prepare('SELECT * FROM units WHERE org_id=? ORDER BY id').bind(env.ORG).all();
    const admin = me.role === 'admin', board = results.find((u) => u.board);
    const org = await env.DB.prepare('SELECT name,kind,setup_done,board_label,lesson_label FROM orgs WHERE id=?').bind(env.ORG).first();
    // Everyone needs the unit names to say which unit a decision is for.
    const units = results.filter((u) => !u.board && (admin || u.active)).map(({ id, name, active }) => ({ id, name, active }));
    return json({ user: { id: me.id, name: me.name, username: me.username, title: me.title, role: me.role, unit: me.unit_name, unitId: me.unit_id, mustChange: !!me.must_change, owner: !!me.owner }, org: { name: org.name, kind: org.kind, setupDone: !!org.setup_done, board: org.board_label, lesson: org.lesson_label }, units, board: admin && board ? { id: board.id, name: board.name } : null, today: localParts(Date.now(), env.TIMEZONE).date });
  }
  if (m === 'POST' && path === '/logout') {
    await env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(await sha256(cookieOf(req))).run();
    return json({ ok: true }, 200, { 'set-cookie': cookie(url, '', 0) });
  }
  if (m === 'POST' && path === '/password') {
    const cur = await env.DB.prepare('SELECT salt,pass FROM users WHERE id=?').bind(me.id).first();
    if (!sameText(await passOf(env, cur.salt, needKey(b.old)), cur.pass)) fail(403, 'Eski şifre yanlış.');
    if (b.old === b.key) fail(400, 'Yeni şifre eskisinden farklı olmalı.');
    const salt = randomHex(16);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET salt=?,pass=?,must_change=0 WHERE id=?').bind(salt, await passOf(env, salt, needKey(b.key)), me.id),
      env.DB.prepare('DELETE FROM resets WHERE user_id=?').bind(me.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').bind(me.id, await sha256(cookieOf(req))),
    ]);
    return json({ ok: true });
  }
  if (me.must_change) fail(403, 'Önce şifrenizi değiştirin.', { code: 'password' });

  if (m === 'GET' && path === '/google/callback') {
    if (me.role !== 'admin') fail(403, 'Yetkiniz yok.');
    const st = JSON.parse(await drive.getSetting(env, 'google_state') || '{}');
    let result = 'ok';
    try {
      if (!st.state || st.state !== url.searchParams.get('state') || st.user !== me.id || st.exp < Date.now()) fail(400, 'Bağlantı isteğinin süresi dolmuş. Tekrar deneyin.');
      await env.DB.prepare("DELETE FROM org_settings WHERE org_id=? AND k='google_state'").bind(env.ORG).run();
      if (!url.searchParams.get('code')) fail(400, 'Google izni verilmedi.');
      const email = await drive.connect(env, url, url.searchParams.get('code'));
      await log(env, me, 'Google Drive bağladı', { detail: email }).run();
    } catch (e) { if (!(e instanceof HttpError)) throw e; result = e.message; }
    return Response.redirect(`${url.origin}/?google=${encodeURIComponent(result)}`, 302);
  }
  if (path.startsWith('/admin/')) {
    if (me.role !== 'admin') fail(403, 'Yetkiniz yok.');
    return admin(env, me, req, url, path.slice(6), b);
  }
  if (m === 'GET' && path === '/home') return homeCounts(env, me);
  if (m === 'GET' && path === '/logo') return getLogo(env);
  if ((x = /^\/minutes(?:\/([\w-]{36}))?$/.exec(path))) return minuteRoute(env, me, m, x[1], url.searchParams, b);
  if ((x = /^\/decisions(?:\/([\w-]{36}))?$/.exec(path))) return decisionRoute(env, me, m, x[1], url.searchParams, b);
  if (path === '/files') {
    if (m === 'GET') return listFiles(env, me, url.searchParams);
    if (m === 'POST') return initUpload(env, me, url, b);
  }
  if ((x = /^\/files\/([\w-]{36})(?:\/(\w+))?$/.exec(path))) {
    const [, id, act] = x;
    if (m === 'POST' && act === 'progress') return json(await resumeState(env, url.origin, await own(env, me, id)));
    if (m === 'PUT' && act === 'thumb') {
      await own(env, me, id);
      if (!(+req.headers.get('content-length') <= 200000)) fail(413, 'Önizleme çok büyük.');
      const data = await req.arrayBuffer();
      if (data.byteLength > 200000) fail(413, 'Önizleme çok büyük.');
      await env.DB.batch([
        env.DB.prepare('INSERT INTO thumbs(file_id,data) VALUES(?1,?2) ON CONFLICT(file_id) DO UPDATE SET data=?2').bind(id, data),
        env.DB.prepare('UPDATE files SET has_thumb=1 WHERE id=?').bind(id),
      ]);
      return json({ ok: true });
    }
    if (m === 'POST' && act === 'complete') return complete(env, me, id);
    if (m === 'GET' && act === 'content') return content(env, me, req, id, url.searchParams.has('download'));
    if (m === 'GET' && act === 'thumb') {
      await fileFor(env, me, id);
      const o = await env.DB.prepare('SELECT data FROM thumbs WHERE file_id=?').bind(id).first() || fail(404, 'Önizleme yok.');
      return new Response(new Uint8Array(o.data), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=604800', 'x-content-type-options': 'nosniff' } });
    }
    if (m === 'DELETE' && !act) {
      const f = await fileFor(env, me, id);
      if (!canDelete(me, f)) fail(403, 'Bu dosyayı silemezsiniz.');
      await trash(env, me, f);
      return json({ ok: true });
    }
  }
  return fail(404, 'Bulunamadı.');
}

/** Zamanlanmış: süresi dolan bekleyenleri ve yarım yüklemeleri Drive çöpüne taşır. */
async function cleanup(env) {
  const now = Date.now();
  // Small batch: the free plan limits subrequests and queries per run; the rest follows next hour.
  const { results } = await env.DB.prepare(`SELECT f.* FROM files f JOIN orgs o ON o.id=f.org_id WHERE f.in_waiting=1 AND o.suspended_at IS NULL AND
    (f.status IN ('rejected','expired') OR (f.status IN ('pending','deleted') AND MAX(f.created_at,o.resumed_at)<?) OR (f.status='uploading' AND f.created_at<?))
    ORDER BY RANDOM() LIMIT 7`).bind(now - keepMs(env), now - 5 * DAY).all();
  for (const f of results) {
    const scoped = forOrg(env, f.org_id);
    if (['pending', 'deleted', 'uploading'].includes(f.status)) {
      const c = await env.DB.prepare("UPDATE files SET status='expired', has_thumb=0 WHERE id=? AND status=?").bind(f.id, f.status).run();
      if (!c.meta.changes) continue;
      await env.DB.batch([
        env.DB.prepare('DELETE FROM thumbs WHERE file_id=?').bind(f.id),
        ...(f.status === 'pending' ? [log(scoped, null, 'süresi doldu', { file: f, detail: `${f.name}: ${env.KEEP_DAYS} gün onaylanmadı` })] : []),
      ]);
    }
    await discard(scoped, f).catch((e) => console.error('discard', f.id, e.message));
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(now),
    env.DB.prepare('DELETE FROM login_fails WHERE at<?').bind(now - DAY),
    env.DB.prepare('DELETE FROM resets WHERE expires<?').bind(now),
  ]);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // The phone's Share menu; normally answered on the phone by public/sw.js
    if (req.method === 'POST' && url.pathname === '/paylas') return Response.redirect(`${url.origin}/?paylas=hata`, 303);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await route(req, env, url); } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
      console.error(e.stack || e);
      return json({ error: 'Beklenmeyen bir hata oldu. Tekrar deneyin.' }, 500);
    }
  },
  async scheduled(_, env) { await cleanup(env); },
};
