/*
 * Meeting minutes. Every permission is decided here, never in the browser.
 *  - unapproved minute: its author and admins
 *  - approved minute (full text): users of its unit and admins
 *  - decisions of approved minutes: every signed-in account, and nothing else from the minute
 * The board (units.board) is the unit of the minutes that concern everyone. No account belongs to it,
 * so only admins read those in full. A decision may name its own unit (decisions.unit_id).
 */
import { fail, json, localParts, log, orgOf, randomHex, text } from './util.js';
import { rosterRows } from './meeting-report.js';

const LIMITS = { attendees: 3000, agenda: 5000, notes: 10000, decision: 1000, owner: 80, owners: 10, lesson: 200, decisions: 50 };
const PAGE = 60;
const DATE = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const fold = (s) => String(s).normalize('NFC').toLocaleLowerCase('tr');
const isAdmin = (user) => user.role === 'admin';
const sameUnit = (user, m) => isAdmin(user) || m.unit_id === user.unit_id;
const canRead = (user, m) => isAdmin(user) || (m.status === 'approved' ? m.unit_id === user.unit_id : m.user_id === user.id);
// An approved minute is published text: only an admin may change it.
const canEdit = (user, m) => isAdmin(user) || (m.status !== 'approved' && m.user_id === user.id && m.unit_id === user.unit_id);

const SELECT = `SELECT m.*, u.name user_name, n.name unit_name, n.board, a.name decided_name
  FROM minutes m JOIN users u ON u.id=m.user_id JOIN units n ON n.id=m.unit_id LEFT JOIN users a ON a.id=m.decided_by`;

async function minuteFor(env, user, id) {
  const m = await env.DB.prepare(`${SELECT} WHERE m.id=? AND m.org_id=? AND m.deleted_at IS NULL`).bind(id, orgOf(env)).first();
  // A minute you may not read looks like it does not exist.
  if (!m || !canRead(user, m)) fail(404, 'Tutanak bulunamadı.');
  return m;
}
const decisionsOf = async (env, id) => (await env.DB.prepare(`SELECT d.*, n.name unit_name
  FROM decisions d LEFT JOIN units n ON n.id=d.unit_id WHERE d.minute_id=? ORDER BY d.pos`).bind(id).all()).results;

const summary = (m) => ({
  id: m.id, date: m.meeting_date, unit: m.unit_name, unitId: m.unit_id, user: m.user_name, status: m.status,
  reason: m.status === 'rejected' ? m.reject_reason : null,
});

async function list(env, user, q) {
  const mine = isAdmin(user) ? '1' : "((m.user_id=?1 AND m.status<>'approved') OR (m.status='approved' AND m.unit_id=?2))";
  const where = `m.org_id=${Math.floor(orgOf(env))} AND m.deleted_at IS NULL AND ${mine}`;
  const args = isAdmin(user) ? [] : [user.id, user.unit_id];
  const skip = Math.max(0, +q.get('skip') || 0);
  const { results } = await env.DB.prepare(`SELECT m.id,m.meeting_date,m.unit_id,m.status,m.reject_reason,substr(m.agenda,1,120) agenda,u.name user_name,n.name unit_name
    FROM minutes m JOIN users u ON u.id=m.user_id JOIN units n ON n.id=m.unit_id WHERE ${where}
    ORDER BY (m.status='pending') DESC, m.meeting_date DESC, m.created_at DESC, m.id LIMIT ${PAGE + 1} OFFSET ${Math.floor(skip)}`).bind(...args).all();
  return json({ minutes: results.slice(0, PAGE).map((m) => ({ ...summary(m), first: m.agenda.split('\n')[0] })), more: results.length > PAGE });
}

async function read(env, user, id) {
  const m = await minuteFor(env, user, id);
  return json({
    minute: {
      ...summary(m), rev: m.rev, board: !!m.board, lesson: m.lesson, attendance: m.attendance ? JSON.parse(m.attendance) : [], attendees: m.attendees, agenda: m.agenda, notes: m.notes, decidedBy: m.decided_name, decidedAt: m.decided_at,
      canEdit: canEdit(user, m), canDecide: isAdmin(user) && m.status === 'pending', canMark: m.status === 'approved' && sameUnit(user, m),
      decisions: (await decisionsOf(env, id)).map((d) => ({ id: d.id, text: d.text, owner: d.owner, due: d.due, done: !!d.done, unit: d.unit_id, unitName: d.unit_name, num: d.num })),
    },
  });
}

/** Refuses oversized text instead of cutting it, so that nothing is lost silently. */
function field(value, max, label) {
  const s = String(value ?? '').replace(/\r\n?/g, '\n').trim();
  return s.length <= max ? s : fail(400, `${label} çok uzun (en fazla ${max} karakter).`);
}

/** One responsible person per line. */
function owners(value) {
  const names = [...new Set(String(value ?? '').split('\n').map((x) => x.trim()).filter(Boolean))];
  if (names.length > LIMITS.owners) fail(400, `Bir karara en fazla ${LIMITS.owners} sorumlu yazılabilir.`);
  return names.map((n) => field(n, LIMITS.owner, 'Sorumlu')).join('\n');
}

function readForm(b) {
  const date = String(b.date || '');
  if (!DATE.test(date)) fail(400, 'Tarih geçersiz.');
  const rows = Array.isArray(b.decisions) ? b.decisions : [];
  if (rows.length > LIMITS.decisions) fail(400, `Bir tutanakta en fazla ${LIMITS.decisions} karar olabilir.`);
  const decisions = [];
  for (const r of rows) {
    const d = { id: String(r?.id || ''), text: field(r?.text, LIMITS.decision, 'Karar'), owner: owners(r?.owner), due: String(r?.due || ''), done: r?.done === true,
      // absent (a page or draft from before units on decisions) is not the same as "no unit" (null)
      unit: r?.unit === undefined ? undefined : Number(r.unit) || null };
    if (!d.text && !d.owner && !d.due) continue;
    if (!d.text) fail(400, 'Karar metnini yazın.');
    if (d.due && !DATE.test(d.due)) fail(400, 'Son tarih geçersiz.');
    decisions.push(d);
  }
  const f = { date, attendees: field(b.attendees, LIMITS.attendees, 'Katılanlar'), agenda: field(b.agenda, LIMITS.agenda, 'Gündem'), notes: field(b.notes, LIMITS.notes, 'Notlar'), decisions };
  // only ŞYK minutes keep these; absent (an older page or draft) is not the same as empty
  f.lesson = b.lesson === undefined ? undefined : field(b.lesson, LIMITS.lesson, 'Ders');
  f.attendance = b.attendance === undefined ? undefined : rosterRows(b.attendance, true);
  if (!f.attendees && !f.agenda && !f.notes && !decisions.length && !f.attendance?.some((r) => r.mark)) fail(400, 'Tutanak boş.');
  return f;
}

/** Attendance and Rıdvan Dersi as stored: nothing for a unit minute. */
const boardFields = (unit, f, m) => !unit.board ? ['', ''] : [
  f.attendance === undefined ? m?.attendance ?? '' : f.attendance.length ? JSON.stringify(f.attendance) : '',
  f.lesson ?? m?.lesson ?? '',
];

/**
 * A unit user writes for their own unit only; an admin for any open unit or the board.
 * A decision may be for any open unit (never the board), or keep the one it already had.
 */
async function unitsFor(env, user, wanted, current, decisions, old = []) {
  const units = new Map((await env.DB.prepare('SELECT * FROM units WHERE org_id=?').bind(orgOf(env)).all()).results.map((u) => [u.id, u]));
  const id = Number(wanted) || current || (isAdmin(user) ? 0 : user.unit_id);
  if (!isAdmin(user) && id !== user.unit_id) fail(403, 'Yalnız kendi biriminiz için tutanak yazabilirsiniz.');
  const unit = units.get(id);
  if (!unit || (!unit.active && id !== current)) fail(400, 'Birim seçin.');
  for (const d of decisions) {
    if (!d.unit) continue;
    const u = units.get(d.unit);
    if (!u || u.board || (!u.active && old.find((x) => x.id === d.id)?.unit_id !== d.unit)) fail(400, 'Kararın birimi seçilemiyor. Başka birim seçin.');
  }
  return unit;
}

/**
 * Replaces the decision rows in one statement (the free plan limits queries per request).
 * It only acts if this very write of the minute (rev) went through.
 */
function writeDecisions(env, user, minuteId, rev, decisions, old) {
  const known = new Map(old.map((d) => [d.id, d]));
  const rows = decisions.map((d) => {
    const was = known.get(d.id); // ids from other minutes are never accepted
    known.delete(d.id);
    return {
      id: was ? d.id : crypto.randomUUID(), text: d.text, owner: d.owner, due: d.due, done: d.done ? 1 : 0, search: fold(`${d.text}\n${d.owner}`),
      unit: d.unit === undefined ? was?.unit_id ?? null : d.unit,
      num: was?.num || '', // given by the server only
      at: !d.done ? null : was?.done ? was.done_at : Date.now(), by: !d.done ? null : was?.done ? was.done_by : user.id,
    };
  });
  const won = 'EXISTS (SELECT 1 FROM minutes WHERE id=?1 AND rev=?2)';
  return [
    env.DB.prepare(`DELETE FROM decisions WHERE minute_id=?1 AND ${won}`).bind(minuteId, rev),
    env.DB.prepare(`INSERT INTO decisions(id,minute_id,pos,text,owner,due,done,done_at,done_by,search,unit_id,num)
      SELECT value->>'id', ?1, key, value->>'text', value->>'owner', value->>'due', value->>'done', value->>'at', value->>'by', value->>'search', value->>'unit', value->>'num'
      FROM json_each(?3) WHERE ${won}`).bind(minuteId, rev, JSON.stringify(rows)),
  ];
}

/**
 * Gives a number (year/sequence within the organisation) to each decision of an approved minute that has none yet.
 * Meant to run in the same batch as the write that approved or changed the minute; does nothing unless that write (rev) went through.
 */
function numberDecisions(env, minuteId, rev) {
  const org = orgOf(env);
  const year = '(SELECT substr(meeting_date,1,4) FROM minutes WHERE id=?1)';
  return [
    env.DB.prepare(`UPDATE decisions SET num=r.num FROM (
        SELECT id, ${year} || '/' || (COALESCE((SELECT last FROM decision_seq WHERE org_id=?3 AND year=${year}),0) + row_number() OVER (ORDER BY pos)) num
        FROM decisions WHERE minute_id=?1 AND num='' AND EXISTS (SELECT 1 FROM minutes WHERE id=?1 AND rev=?2 AND status='approved')) r
      WHERE decisions.id=r.id`).bind(minuteId, rev, org),
    env.DB.prepare(`INSERT INTO decision_seq(org_id,year,last)
        SELECT ?2, substr(num,1,4), MAX(CAST(substr(num,6) AS INTEGER)) FROM decisions WHERE minute_id=?1 AND num<>'' GROUP BY substr(num,1,4)
        ON CONFLICT(org_id,year) DO UPDATE SET last=MAX(last,excluded.last)`).bind(minuteId, org),
  ];
}

async function create(env, user, b) {
  const id = String(b.id || '');
  if (!UUID.test(id)) fail(400, 'Geçersiz istek.');
  const f = readForm(b), chosen = await unitsFor(env, user, b.unit, undefined, f.decisions), rev = randomHex(16), now = Date.now();
  const unit = chosen.id, [attendance, lesson] = boardFields(chosen, f);
  if (f.date > localParts(now, env.TIMEZONE).date) fail(400, 'Toplantı tarihi ileride olamaz.');
  const [ins] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO minutes(org_id,id,unit_id,user_id,meeting_date,attendees,agenda,notes,attendance,lesson,status,rev,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?,?,?) ON CONFLICT(id) DO NOTHING`).bind(orgOf(env), id, unit, user.id, f.date, f.attendees, f.agenda, f.notes, attendance, lesson, rev, now, now),
    ...writeDecisions(env, user, id, rev, f.decisions, []),
  ]);
  // The id comes from the phone's draft, so a retry after a lost answer cannot create a second copy.
  if (!ins.meta.changes) fail(409, 'Bu tutanak daha önce gönderilmiş. Listeden açıp düzenleyin.', { code: 'exists' });
  await log(env, user, 'tutanak yazdı', { unit, detail: f.date }).run();
  return json({ ok: true, id });
}

const STALE = 'Tutanak bu arada değişmiş. Sayfayı yenileyip tekrar bakın.';

async function update(env, user, id, b) {
  const m = await minuteFor(env, user, id);
  if (!canEdit(user, m)) fail(403, m.status === 'approved' ? 'Onaylanmış tutanağı yalnız yönetici düzenleyebilir.' : 'Bu tutanağı düzenleyemezsiniz.');
  if (b.rev !== m.rev) fail(409, STALE, { code: 'stale' });
  const f = readForm(b), old = await decisionsOf(env, id);
  const chosen = await unitsFor(env, user, b.unit, m.unit_id, f.decisions, old), rev = randomHex(16);
  const unit = chosen.id, [attendance, lesson] = boardFields(chosen, f, m);
  if (f.date > localParts(Date.now(), env.TIMEZONE).date) fail(400, 'Toplantı tarihi ileride olamaz.');
  const status = m.status === 'approved' ? 'approved' : 'pending'; // a corrected rejection goes back to the queue
  const [upd] = await env.DB.batch([
    env.DB.prepare(`UPDATE minutes SET unit_id=?, meeting_date=?, attendees=?, agenda=?, notes=?, attendance=?, lesson=?, status=?, rev=?, updated_at=?, reject_reason=NULL
      WHERE id=? AND rev=?`).bind(unit, f.date, f.attendees, f.agenda, f.notes, attendance, lesson, status, rev, Date.now(), id, m.rev),
    ...writeDecisions(env, user, id, rev, f.decisions, old),
    ...numberDecisions(env, id, rev),
  ]);
  if (!upd.meta.changes) fail(409, STALE, { code: 'stale' });
  await log(env, user, 'tutanak düzenledi', { unit, detail: f.date }).run();
  return json({ ok: true, id });
}

export async function minuteRoute(env, user, method, id, q, b) {
  if (method === 'GET') return id ? read(env, user, id) : list(env, user, q);
  if (method === 'POST') return id ? update(env, user, id, b) : create(env, user, b);
  return fail(404, 'Bulunamadı.');
}

/** Hides the minute and its decisions from every screen; the row is kept in the database. */
async function remove(env, user, m, b) {
  if (b.rev !== m.rev) fail(409, STALE, { code: 'stale' });
  const r = await env.DB.prepare('UPDATE minutes SET deleted_at=?, rev=? WHERE id=? AND rev=?').bind(Date.now(), randomHex(16), m.id, m.rev).run();
  if (!r.meta.changes) fail(409, STALE, { code: 'stale' });
  await log(env, user, 'tutanak sildi', { unit: m.unit_id, detail: m.meeting_date }).run();
  return json({ ok: true });
}

/** Reached through /api/admin/ only, so the caller is already known to be an admin. */
export async function minuteAdminRoute(env, user, id, action, b) {
  const m = await minuteFor(env, user, id);
  if (action === 'delete') return remove(env, user, m, b);
  if (m.status !== 'pending') fail(409, 'Bu tutanak artık onay beklemiyor.');
  if (b.rev !== m.rev) fail(409, STALE, { code: 'stale' });
  const approve = action === 'approve';
  const reason = approve ? null : field(b.reason, 300, 'Sebep') || fail(400, 'Geri çevirme sebebini yazın.');
  const rev = randomHex(16); // new rev: an edit in flight cannot undo this
  const [r] = await env.DB.batch([
    env.DB.prepare("UPDATE minutes SET status=?, reject_reason=?, decided_by=?, decided_at=?, rev=? WHERE id=? AND rev=? AND status='pending'")
      .bind(approve ? 'approved' : 'rejected', reason, user.id, Date.now(), rev, id, m.rev),
    ...numberDecisions(env, id, rev),
  ]);
  if (!r.meta.changes) fail(409, STALE, { code: 'stale' });
  await log(env, user, approve ? 'tutanak onayladı' : 'tutanak geri çevirdi', { unit: m.unit_id, detail: m.meeting_date + (reason ? `: ${reason}` : '') }).run();
  return json({ ok: true });
}

// Part of the admin overview that the files screens need too: a database that has not had
// migration 0002 applied yet must not take those screens down.
export const waitingMinutes = (env) => env.DB.prepare("SELECT COUNT(*) n FROM minutes WHERE org_id=? AND status='pending' AND deleted_at IS NULL").bind(orgOf(env)).first()
  .then((r) => r.n, (e) => (console.error('minutes', e.message), 0));

/** The unit a decision is shown under: its own, else the minute's. */
const UNIT_OF = 'COALESCE(d.unit_id,m.unit_id)';
// The decision's unit may mark it, and so may those who may read the whole minute.
const canMark = (user, d) => sameUnit(user, d) || d.own_unit === user.unit_id;

async function decisionList(env, user, q) {
  const done = q.get('status') === 'done';
  const where = ['m.org_id=?', "m.status='approved'", 'm.deleted_at IS NULL', 'd.done=?'], args = [orgOf(env), done ? 1 : 0];
  const word = fold(text(q.get('q'), 60));
  if (word) {
    // Search covers only what this list shows: decision text, responsible person and unit name.
    const { results } = await env.DB.prepare('SELECT id,name FROM units WHERE org_id=?').bind(orgOf(env)).all();
    const units = results.filter((u) => fold(u.name).includes(word)).map((u) => +u.id);
    // instr, not LIKE: D1 refuses LIKE patterns over 50 bytes, which Turkish text reaches quickly
    where.push(`(instr(d.search, ?)>0 OR d.num=?${units.length ? ` OR ${UNIT_OF} IN (${units.join(',')})` : ''})`);
    args.push(word, word);
  }
  const skip = Math.floor(Math.max(0, +q.get('skip') || 0));
  const order = done ? 'd.done_at DESC' : "(d.due='') ASC, d.due ASC, m.meeting_date DESC";
  const { results } = await env.DB.prepare(`SELECT d.id,d.num,d.text,d.owner,d.due,d.done,d.minute_id,d.unit_id own_unit,m.unit_id,m.meeting_date,n.name unit_name
    FROM decisions d JOIN minutes m ON m.id=d.minute_id JOIN units n ON n.id=${UNIT_OF}
    WHERE ${where.join(' AND ')} ORDER BY ${order}, d.id LIMIT ${PAGE + 1} OFFSET ${skip}`).bind(...args).all();
  return json({
    decisions: results.slice(0, PAGE).map((d) => ({
      id: d.id, num: d.num, text: d.text, owner: d.owner, due: d.due, done: !!d.done, unit: d.unit_name, date: d.meeting_date,
      ...(canMark(user, d) ? { canMark: true } : {}),
      // The link only for those who may read the whole minute
      ...(sameUnit(user, d) ? { minute: d.minute_id } : {}),
    })),
    more: results.length > PAGE,
  });
}

async function mark(env, user, id, done) {
  if (typeof done !== 'boolean') fail(400, 'Geçersiz istek.');
  const d = await env.DB.prepare("SELECT d.done,d.text,d.minute_id,d.unit_id own_unit,m.unit_id FROM decisions d JOIN minutes m ON m.id=d.minute_id WHERE d.id=? AND m.org_id=? AND m.status='approved' AND m.deleted_at IS NULL").bind(id, orgOf(env)).first() || fail(404, 'Karar bulunamadı.');
  if (!canMark(user, d)) fail(403, 'Bu kararı yalnız ilgili birim veya yönetici işaretleyebilir.');
  if (!!d.done === done) return json({ ok: true });
  await env.DB.batch([
    env.DB.prepare('UPDATE decisions SET done=?, done_at=?, done_by=? WHERE id=?').bind(done ? 1 : 0, done ? Date.now() : null, done ? user.id : null, id),
    // an editor who still holds the old status must reload before saving
    env.DB.prepare('UPDATE minutes SET rev=? WHERE id=?').bind(randomHex(16), d.minute_id),
    log(env, user, done ? 'karar yapıldı' : 'kararı yeniden açtı', { unit: d.own_unit ?? d.unit_id, detail: d.text.slice(0, 120) }),
  ]);
  return json({ ok: true });
}

/** Counts for the home screen: open decisions (every account sees them) and the overdue ones shown under the user's unit. */
export async function homeCounts(env, user) {
  const today = localParts(Date.now(), env.TIMEZONE).date;
  const unit = isAdmin(user) ? '' : ` AND ${UNIT_OF}=?3`;
  const r = await env.DB.prepare(`SELECT COUNT(*) open, SUM(d.due<>'' AND d.due<?1${unit}) overdue
    FROM decisions d JOIN minutes m ON m.id=d.minute_id WHERE m.org_id=?2 AND d.done=0 AND m.status='approved' AND m.deleted_at IS NULL`)
    .bind(today, orgOf(env), ...(isAdmin(user) ? [] : [user.unit_id])).first();
  return json({ open: r.open, overdue: r.overdue || 0 });
}

export async function decisionRoute(env, user, method, id, q, b) {
  if (method === 'GET' && !id) return decisionList(env, user, q);
  if (method === 'POST' && id) return mark(env, user, id, b.done);
  return fail(404, 'Bulunamadı.');
}
