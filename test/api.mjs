// Permission rules and error paths of the Worker, in-process. Google is the local fake; single answers are overridden
// with `answer()` to make it fail. Nothing leaves the machine.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import worker from '../src/index.js';
import { lastEvening, localParts, seal, unseal, sameText, cleanName, hmac } from '../src/util.js';
import { d1, openDb, vars } from './local.mjs';
import { g, server, SECRETS } from './fake-google.mjs';

const G = 'http://127.0.0.1:9911';
await new Promise((r) => server.listen(9911, '127.0.0.1', r));
after(() => { server.close(); server.closeAllConnections(); });

const rules = [], real = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const i = rules.findIndex((r) => r.match(String(url), init.method || 'GET'));
  if (i < 0) return real(url, init);
  const r = rules[i]; if (--r.times <= 0) rules.splice(i, 1);
  return r.res();
};
/** The next `times` requests to Google that match get this answer instead. */
const answer = (part, status, body = {}, { method, headers, times = 1 } = {}) => rules.push({
  match: (u, m) => u.includes(part) && (!method || m === method), times,
  res: () => new Response(status === 204 ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers }),
});

const key = (s) => createHash('sha256').update(s).digest('hex');
function app(extra = {}) {
  const db = openDb();
  const env = { ...vars(), APP_SECRET: 'x'.repeat(40), SETUP_KEY: 'kur', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: SECRETS.client,
    GOOGLE_AUTH_BASE: G, GOOGLE_TOKEN_BASE: G, GOOGLE_API_BASE: G, DB: d1(db), ASSETS: { fetch: async () => new Response('asset') }, ...extra };
  const client = (ip) => {
    const c = {
      cookie: '', setCookie: null,
      async req(path, { method, body, raw, headers = {}, base = 'http://app.test' } = {}) {
        const data = raw ?? (body && JSON.stringify(body));
        const r = await worker.fetch(new Request(base + '/api' + path, { method: method || (data ? 'POST' : 'GET'), body: data,
          headers: { 'x-emanet': '1', cookie: c.cookie, ...(body ? { 'content-type': 'application/json' } : {}), ...(raw ? { 'content-length': String(raw.length) } : {}), ...(ip ? { 'cf-connecting-ip': ip } : {}), ...headers } }), env);
        const sc = r.headers.get('set-cookie'); if (sc) { c.setCookie = sc; c.cookie = sc.split(';')[0]; }
        return r;
      },
      async j(path, o) { const r = await c.req(path, o); return { s: r.status, ...(await r.json()) }; },
      async ok(path, o) { const r = await c.j(path, o); assert.equal(r.s, 200, `${path}: ${JSON.stringify(r)}`); return r; },
      login: (u, p) => c.j('/login', { body: { username: u, key: key(p) } }),
    };
    return c;
  };
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  return { db, env, client, run, one, cron: () => worker.scheduled(null, env) };
}

/** An admin, two unit users and a connected Drive. */
async function world(extra) {
  rules.length = 0; g.files.clear(); g.sessions.clear(); Object.assign(g, { revoke: false, quota: 15e9, failPatch: false });
  const a = app(extra), admin = a.client(), ali = a.client(), veli = a.client();
  await admin.ok('/setup', { body: { setup: 'kur', username: 'admin', name: 'Yönetici Bir', key: key('a') } });
  const units = (await admin.ok('/me')).units;
  for (const [c, u, unit] of [[ali, 'ali', units[0].id], [veli, 'veli', units[1].id]]) {
    await admin.ok('/admin/users', { body: { username: u, name: u, role: 'user', unit, key: key('tmp') } });
    await c.login(u, 'tmp'); await c.ok('/password', { body: { old: key('tmp'), key: key(u) } });
  }
  const connect = async () => {
    const { url } = await admin.ok('/admin/google/start', { body: {} });
    return (await admin.req('/google/callback?code=c&state=' + new URL(url).searchParams.get('state'))).headers.get('location');
  };
  await connect();
  const send = async (u, buf) => real(u.url, { method: 'PUT', headers: { 'content-range': `bytes 0-${buf.length - 1}/${buf.length}` }, body: buf });
  const init = (c, buf, name = 'f.jpg', more = {}) => c.j('/files', { body: { name, size: buf.length, mime: 'image/jpeg', hash: createHash('sha256').update(buf).digest('hex'), ...more } });
  const upload = async (c, name = 'f.jpg', more, buf = randomBytes(2000)) => {
    const u = await init(c, buf, name, more); assert.equal(u.s, 200, JSON.stringify(u));
    await send(u, buf); await c.ok(`/files/${u.id}/complete`, { body: {} }); return u.id;
  };
  const approve = (id) => admin.j(`/admin/files/${id}/approve`, { body: {} });
  const file = (id) => a.one('SELECT * FROM files WHERE id=?', id);
  return { ...a, admin, ali, veli, units, connect, send, init, upload, approve, file };
}

test('ilk kurulum: yalnız boş veritabanında, doğru anahtarla', async () => {
  const a = app(), c = a.client();
  assert.deepEqual(await c.ok('/setup'), { s: 200, needed: true });
  const b = { setup: 'kur', username: 'yon', name: 'Ad', key: key('p') };
  assert.equal((await c.j('/setup', { body: { ...b, username: 'ö z' } })).s, 400);
  assert.equal((await c.j('/setup', { body: { ...b, name: ' ' } })).s, 400);
  assert.equal((await c.j('/setup', { body: { ...b, key: 'duz-sifre' } })).s, 400);
  await c.ok('/setup', { body: b, base: 'https://app.test' });
  assert.match(c.setCookie, /HttpOnly; SameSite=Lax; Max-Age=5184000; Secure$/);
  assert.equal((await c.ok('/setup')).needed, false);
  const noKey = app({ SETUP_KEY: '' });
  assert.equal((await noKey.client().j('/setup', { body: b })).s, 403);
});

test('APP_SECRET kısa ise hiçbir istek işlenmez; /api dışı statik dosyadır', async () => {
  const a = app({ APP_SECRET: 'kisa' });
  const r = await a.client().j('/setup');
  assert.equal(r.s, 500); assert.match(r.error, /APP_SECRET/);
  assert.equal(await (await worker.fetch(new Request('http://app.test/app.js'), a.env)).text(), 'asset');
});

test('beklenmeyen hata iç ayrıntı sızdırmadan 500 döner; bozuk JSON boş gövde sayılır', async () => {
  const w = await world();
  const r = await w.ali.j('/minutes', { raw: '{bozuk', headers: { 'content-type': 'application/json' } });
  assert.equal(r.s, 400);
  w.db.exec('ALTER TABLE thumbs RENAME TO t2');
  const id = await w.upload(w.ali);
  const e = await w.ali.j(`/files/${id}/thumb`);
  assert.equal(e.s, 500); assert.equal(e.error, 'Beklenmeyen bir hata oldu. Tekrar deneyin.');
});

test('oturum: çıkış, süresi dolma, şifre değişince diğer oturumların düşmesi', async () => {
  const w = await world(), second = w.client();
  await second.login('ali', 'ali');
  assert.equal((await w.ali.j('/password', { body: { old: key('yanlis'), key: key('n') } })).s, 403);
  assert.equal((await w.ali.j('/password', { body: { old: key('ali'), key: key('ali') } })).s, 400);
  await w.ali.ok('/password', { body: { old: key('ali'), key: key('yeni') } });
  assert.equal((await second.j('/me')).s, 401); await w.ali.ok('/me');
  const kept = w.ali.cookie;
  await w.ali.ok('/logout', { body: {} });
  assert.match(w.ali.setCookie, /Max-Age=0/);
  w.ali.cookie = kept; assert.equal((await w.ali.j('/me')).s, 401);
  w.run('UPDATE sessions SET expires=1'); w.run("INSERT INTO login_fails(key,at) VALUES('eski',1)");
  assert.equal((await w.admin.j('/me')).s, 401);
  await w.cron();
  assert.equal(w.one('SELECT COUNT(*) n FROM sessions').n, 0); assert.equal(w.one('SELECT COUNT(*) n FROM login_fails').n, 0);
});

test('giriş kilidi: aynı adresten 40 hata sonrası başka kullanıcı adı da kilitlenir; başka adres girebilir', async () => {
  const w = await world(), bad = w.client('203.0.113.7');
  for (let i = 0; i < 40; i++) assert.equal((await bad.login('yok' + (i % 20), 'x')).s, 401);
  assert.equal((await bad.login('ali', 'ali')).s, 429);
  assert.equal((await w.client('203.0.113.8').login('ali', 'ali')).s, 200);
});

test('kullanıcı yönetimi: çakışma, kendi hesabı, sıfırlama ve olmayan kullanıcı', async () => {
  const w = await world();
  const users = (await w.admin.ok('/admin/users')).users;
  const me = users.find((u) => u.username === 'admin'), ali = users.find((u) => u.username === 'ali');
  assert.equal((await w.admin.j('/admin/users', { body: { username: 'ALI ', name: 'x', unit: w.units[0].id, key: key('x') } })).s, 409);
  assert.equal((await w.admin.j('/admin/users', { body: { username: 'bir', name: '', unit: w.units[0].id, key: key('x') } })).s, 400);
  assert.equal((await w.admin.j(`/admin/users/${me.id}`, { body: { name: 'a', role: 'user', unit: w.units[0].id } })).s, 400);
  await w.admin.ok(`/admin/users/${ali.id}`, { body: { name: 'Ali Yeni', title: 'Eğitim', role: 'admin' } });
  assert.equal((await w.ali.ok('/me')).user.role, 'admin');
  assert.equal((await w.admin.j(`/admin/users/${me.id}/password`, { body: { key: key('x') } })).s, 400);
  assert.equal((await w.admin.j(`/admin/users/${me.id}/active`, { body: { active: false } })).s, 400);
  assert.equal((await w.admin.j('/admin/users/999/active', { body: { active: false } })).s, 404);
  await w.admin.ok(`/admin/users/${ali.id}/password`, { body: { key: key('gecici') } });
  assert.equal((await w.ali.j('/me')).s, 401);
  await w.ali.login('ali', 'gecici');
  assert.equal((await w.ali.j('/files')).code, 'password');
  await w.admin.ok(`/admin/users/${ali.id}/active`, { body: { active: false } });
  assert.equal((await w.ali.login('ali', 'gecici')).s, 401);
  await w.admin.ok(`/admin/users/${ali.id}/active`, { body: { active: true } });
  assert.equal((await w.ali.login('ali', 'gecici')).s, 200);
});

test('birim yönetimi: boş ad, aynı ad, açık hesabı olan birim kapatılamaz', async () => {
  const w = await world();
  assert.equal((await w.admin.j('/admin/units', { body: { name: '  ' } })).s, 400);
  assert.equal((await w.admin.j('/admin/units', { body: { name: w.units[0].name } })).s, 409);
  assert.equal((await w.admin.j(`/admin/units/${w.units[0].id}`, { body: { name: w.units[0].name, active: false } })).s, 409);
  assert.equal((await w.ali.j('/admin/units', { body: { name: 'x' } })).s, 403);
  assert.equal((await w.admin.j('/admin/yok')).s, 404);
  assert.equal((await w.admin.j('/yok')).s, 404);
});

test('Google bağlama hataları yöneticiye anlaşılır metinle döner, anahtar saklanmaz', async () => {
  const nokeys = app({ GOOGLE_CLIENT_ID: '' }), a = nokeys.client();
  await a.ok('/setup', { body: { setup: 'kur', username: 'yon', name: 'Ad', key: key('p') } });
  assert.equal((await a.j('/admin/google/start', { body: {} })).s, 409);

  const w = await world();
  const result = async () => new URL(await w.connect()).searchParams.get('google');
  const token = { access_token: SECRETS.access, expires_in: 3600, refresh_token: 'r', scope: 'https://www.googleapis.com/auth/drive.file' };
  answer('/token', 500, 'html'); assert.match(await result(), /yanıt vermiyor/);
  answer('/token', 200, { ...token, refresh_token: undefined }); assert.match(await result(), /kalıcı izin vermedi/);
  answer('/token', 200, { ...token, scope: 'email' }); assert.match(await result(), /Drive izni işaretlenmemiş/);
  answer('/about', 403); assert.match(await result(), /Drive API açık mı/);
  const { url } = await w.admin.ok('/admin/google/start', { body: {} });
  const state = new URL(url).searchParams.get('state');
  const r = await w.admin.req('/google/callback?state=' + state);
  assert.match(new URL(r.headers.get('location')).searchParams.get('google'), /izni verilmedi/);
  assert.equal((await w.ali.j('/google/callback?code=c&state=x')).s, 403);
  await w.admin.ok('/admin/google/start', { body: {} });
  w.run("UPDATE org_settings SET v=json_set(v,'$.exp',1) WHERE k='google_state'");
  const st = JSON.parse(w.one("SELECT v FROM org_settings WHERE k='google_state'").v).state;
  assert.match((await w.admin.req('/google/callback?code=c&state=' + st)).headers.get('location'), /dolmu/);
  // a broken answer is not swallowed as a "result"
  await w.admin.ok('/admin/google/start', { body: {} });
  const st2 = JSON.parse(w.one("SELECT v FROM org_settings WHERE k='google_state'").v).state;
  answer('/about', 200, 'not json');
  assert.equal((await w.admin.req('/google/callback?code=c&state=' + st2)).status, 500);
});

test('başka Google hesabı bağlanınca eski klasörler ve yükleme oturumları unutulur', async () => {
  const w = await world();
  const u = await w.init(w.ali, randomBytes(100));
  assert.ok(w.one("SELECT 1 x FROM org_settings WHERE k='folder:root'"));
  answer('/about', 200, { user: { emailAddress: 'baska@example.org' } });
  assert.match(await w.connect(), /google=ok/);
  assert.equal(w.one("SELECT 1 x FROM org_settings WHERE k LIKE 'folder:%'"), undefined);
  assert.equal(w.file(u.id).drive_session, null);
});

test('erişim anahtarının süresi dolunca yenilenir; yenileme anahtarı yoksa bağlanın denir', async () => {
  const w = await world();
  const old = await seal(w.env.APP_SECRET, JSON.stringify({ t: 'eski', exp: 1 }));
  w.run("UPDATE org_settings SET v=? WHERE k='google_access'", old);
  await w.upload(w.ali);
  assert.notEqual(w.one("SELECT v FROM org_settings WHERE k='google_access'").v, old);
  const id = await w.upload(w.ali, 'g.jpg');
  w.run("DELETE FROM org_settings WHERE k IN ('google_access','google_refresh')");
  assert.equal((await w.approve(id)).code, 'google');
});

test('yükleme doğrulaması: boyut, tür, tarih, birim', async () => {
  const w = await world({ MAX_FILE_MB: '1' });
  const hash = key('h');
  const post = (body, c = w.ali) => c.j('/files', { body: { name: 'a', size: 10, hash, ...body } });
  assert.equal((await post({ size: 0 })).s, 400);
  assert.equal((await post({ size: 1.5 })).s, 400);
  assert.equal((await post({ size: 2 * 1048576 })).s, 413);
  assert.equal((await post({ hash: 'kisa' })).s, 400);
  assert.equal((await post({ date: '2026-13-01' })).s, 400);
  assert.match((await post({}, w.admin)).error, /Birim seçin/);
  const r = await post({ mime: 'bozuk tür', name: '../a\u0000b' }, w.ali);
  assert.equal(r.s, 200);
  assert.equal(w.file(r.id).mime, 'application/octet-stream');
  assert.equal(w.file(r.id).name, '.. a b');
  assert.equal(w.file(r.id).event_date, localParts(Date.now(), 'Europe/London').date);
});

test('başkasının dosyasının yerine koyulamaz; aynı birimde uyarı çıkar', async () => {
  const w = await world(), buf = randomBytes(500), second = w.client();
  await w.admin.ok('/admin/users', { body: { username: 'can', name: 'can', unit: w.units[0].id, key: key('t') } });
  await second.login('can', 't'); await second.ok('/password', { body: { old: key('t'), key: key('can') } });
  await w.upload(w.ali, 'a.jpg', {}, buf);
  const d = await w.init(second, buf);
  assert.equal(d.s, 409); assert.equal(d.duplicate.canReplace, false);
  assert.equal((await w.init(second, buf, 'b.jpg', { duplicate: 'replace' })).s, 403);
});

test('Drive hataları: dolu, yoğun ve diğerleri ayrı mesajlar; kayıt açılmaz', async () => {
  const w = await world();
  const cases = [[403, { error: 'storageQuotaExceeded' }, 507, /dolu/], [429, {}, 503, /yoğun/], [403, { error: 'userRateLimitExceeded' }, 503, /yoğun/], [500, {}, 502, /tamamlanamadı/]];
  for (const [status, body, out, msg] of cases) {
    answer('/upload/drive/v3/files', status, body);
    const r = await w.init(w.ali, randomBytes(50));
    assert.equal(r.s, out); assert.match(r.error, msg);
  }
  answer('/upload/drive/v3/files', 200, {});
  assert.match((await w.init(w.ali, randomBytes(50))).error, /yükleme adresi vermedi/);
  assert.equal(w.one('SELECT COUNT(*) n FROM files').n, 0);
  answer('fields=storageQuota', 500); assert.equal((await w.init(w.ali, randomBytes(50))).s, 502);
  answer('fields=storageQuota', 200, { storageQuota: {} }); assert.equal((await w.init(w.ali, randomBytes(50))).s, 200, 'no limit');
});

test('Drive klasörü silinmiş veya çöpteyse yenisi açılır; başka hata yükseltilir', async () => {
  const w = await world();
  await w.init(w.ali, randomBytes(50));
  const saved = () => w.one("SELECT v FROM org_settings WHERE k='folder:root'").v, first = saved();
  answer('fields=id,trashed', 200, { id: first, trashed: true });
  await w.init(w.ali, randomBytes(51)); assert.notEqual(saved(), first);
  answer('fields=id,trashed', 404); assert.equal((await w.init(w.ali, randomBytes(52))).s, 200);
  answer('fields=id,trashed', 500); assert.equal((await w.init(w.ali, randomBytes(53))).s, 502);
  w.run("DELETE FROM org_settings WHERE k LIKE 'folder:%'");
  answer('/drive/v3/files?fields=id', 500, {}, { method: 'POST' }); assert.equal((await w.init(w.ali, randomBytes(54))).s, 502);
});

test('yarım yükleme: oturum kaybolduysa yenisi açılır, dosya Drive\'daysa tamamlandı sayılır', async () => {
  const w = await world(), buf = randomBytes(1000);
  const u = await w.init(w.ali, buf);
  g.sessions.clear();
  const again = await w.init(w.ali, buf);
  assert.equal(again.id, u.id); assert.notEqual(again.url, u.url); assert.equal(again.done, false);
  await w.send(again, buf); g.sessions.clear();
  const done = await w.ali.ok(`/files/${u.id}/progress`, { body: {} });
  assert.deepEqual([done.done, done.url, done.offset], [true, null, 1000]);
  await w.ali.ok(`/files/${u.id}/complete`, { body: {} });
  assert.equal(w.file(u.id).status, 'pending');
  assert.equal((await w.ali.j(`/files/${u.id}/progress`, { body: {} })).s, 409);
  const v = await w.init(w.ali, randomBytes(9));
  answer('/sess/', 500); assert.equal((await w.ali.j(`/files/${v.id}/progress`, { body: {} })).s, 502);
});

test('tamamlama: yalnız yükleyen; iptal edilmiş yükleme kapalıdır', async () => {
  const w = await world();
  const u = await w.init(w.ali, randomBytes(10));
  assert.equal((await w.admin.j(`/files/${u.id}/complete`, { body: {} })).s, 404);
  w.run("UPDATE files SET status='expired' WHERE id=?", u.id);
  assert.equal((await w.ali.j(`/files/${u.id}/complete`, { body: {} })).s, 409);
  w.run("UPDATE files SET status='uploading', drive_session=NULL, drive_parent=NULL WHERE id=?", u.id);
  assert.equal((await w.ali.j(`/files/${u.id}/complete`, { body: {} })).code, 'missing');
});

test('önizleme sınırı ve yokluğu', async () => {
  const w = await world();
  const u = await w.init(w.ali, randomBytes(10));
  assert.equal((await w.ali.j(`/files/${u.id}/thumb`, { method: 'PUT', raw: Buffer.alloc(200001) })).s, 413);
  assert.equal((await w.ali.j(`/files/${u.id}/thumb`, { method: 'PUT', raw: Buffer.alloc(200001), headers: { 'content-length': '10' } })).s, 413);
  assert.equal((await w.ali.j(`/files/${u.id}/thumb`)).s, 404);
  assert.equal((await w.ali.j(`/files/${randomUUID()}/thumb`)).s, 404);
  assert.equal((await w.ali.j(`/files/${u.id}/yok`)).s, 404);
});

test('dosya içeriği: aralık istekleri ve Drive\'ın kaybettiği dosya', async () => {
  const w = await world(), buf = randomBytes(100), id = await w.upload(w.ali, "rapor (1)'*.pdf", { mime: 'application/pdf' }, buf);
  const get = (range) => w.ali.req(`/files/${id}/content`, { headers: range ? { range } : {} });
  const tail = await get('bytes=-10'); assert.equal(tail.status, 206); assert.deepEqual(Buffer.from(await tail.arrayBuffer()), buf.subarray(90));
  const open = await get('bytes=95-'); assert.equal(open.headers.get('content-range'), 'bytes 95-99/100');
  const past = await get('bytes=200-'); assert.equal(past.status, 416); assert.equal(past.headers.get('content-range'), 'bytes */100');
  const odd = await get('bytes=-'); assert.equal(odd.status, 200);
  assert.equal(odd.headers.get('content-disposition'), "inline; filename*=UTF-8''rapor%20%281%29%27%2a.pdf");
  answer('alt=media', 404); assert.equal((await get()).status, 404);
  answer('alt=media', 500); assert.equal((await get()).status, 502);
});

test('onay: Drive\'dan silinmiş veya değişmiş dosya onaylanmaz, beklemede kalır', async () => {
  const w = await world();
  const a = await w.upload(w.ali, 'a.jpg'), b = await w.upload(w.ali, 'b.jpg');
  const drive = (id) => g.files.get(w.file(id).drive_id);
  drive(a).trashed = true;
  assert.equal((await w.approve(a)).s, 410);
  drive(b).size += 1;
  assert.equal((await w.approve(b)).s, 409);
  assert.equal(w.file(a).status, 'pending'); assert.equal(w.file(b).status, 'pending');
  drive(b).size -= 1; g.files.delete(w.file(a).drive_id);
  assert.equal((await w.approve(a)).s, 410);
  assert.equal((await w.approve(b)).done, true);
  assert.equal((await w.approve(b)).done, true, 'repeating is harmless');
  assert.equal((await w.admin.j(`/admin/files/${b}/reject`, { body: {} })).s, 409);
  await w.admin.ok(`/admin/files/${a}/reject`, { body: {} });
  assert.equal((await w.approve(a)).s, 409);
});

test('yerine koyma: eski dosya silinemezse onay yine geçerli ve kayda yazılır', async () => {
  const w = await world(), buf = randomBytes(300);
  const old = await w.upload(w.ali, 'eski.jpg', {}, buf); await w.approve(old);
  const neu = await w.upload(w.ali, 'yeni.jpg', { duplicate: 'replace' }, buf);
  const oldDrive = w.file(old).drive_id;
  answer(`/files/${oldDrive}?fields=id`, 500, {}, { method: 'PATCH' });
  assert.equal((await w.approve(neu)).done, true);
  assert.equal(w.file(neu).status, 'approved'); assert.equal(w.file(old).status, 'approved');
  assert.ok((await w.admin.ok('/admin/log')).log.some((l) => l.action === 'eskisini silemedi'));
});

test('geri çevirme Drive\'a ulaşılamasa da geçerli; zamanlanmış iş sonra temizler', async (t) => {
  const w = await world(), id = await w.upload(w.ali);
  const driveId = w.file(id).drive_id;
  t.mock.method(console, 'error', () => {});
  answer(`/files/${driveId}?fields=id`, 500, {}, { method: 'PATCH' });
  await w.admin.ok(`/admin/files/${id}/reject`, { body: { reason: 'x' } });
  assert.equal(w.file(id).in_waiting, 1); assert.ok(!g.files.get(driveId).trashed);
  answer(`/files/${driveId}?fields=id`, 500, {}, { method: 'PATCH' });
  await w.cron(); assert.equal(w.file(id).in_waiting, 1);
  await w.cron(); assert.equal(w.file(id).in_waiting, 0); assert.ok(g.files.get(driveId).trashed);
});

test('zamanlanmış iş: yarıda kalan oturum iptal edilir, oturumu kaybolmuş yükleme Drive\'da aranır', async () => {
  const w = await world(), buf = randomBytes(100);
  const half = await w.init(w.ali, randomBytes(99), 'h.jpg'), lost = await w.init(w.ali, buf, 'l.jpg'), empty = await w.init(w.ali, randomBytes(98), 'e.jpg');
  await w.send(lost, buf); g.sessions.delete(lost.url.split('/').pop());
  w.run("UPDATE files SET drive_session=NULL, drive_parent=NULL WHERE id=?", empty.id);
  w.run('UPDATE files SET created_at=1');
  await w.cron();
  assert.equal(g.sessions.has(half.url.split('/').pop()), false);
  assert.ok([...g.files.values()].find((f) => f.name === 'l.jpg').trashed);
  assert.deepEqual(w.db.prepare('SELECT DISTINCT status, in_waiting FROM files').all().map((r) => [r.status, r.in_waiting]), [['expired', 0]]);
});

test('silme ve geri alma: yetki, durum ve kalıcı silinmiş dosya', async () => {
  const w = await world(), id = await w.upload(w.ali), approved = await w.upload(w.ali, 'ok.jpg'); await w.approve(approved);
  assert.equal((await w.veli.j(`/files/${id}`, { method: 'DELETE' })).s, 404);
  const second = w.client();
  await w.admin.ok('/admin/users', { body: { username: 'can', name: 'can', unit: w.units[0].id, key: key('t') } });
  await second.login('can', 't'); await second.ok('/password', { body: { old: key('t'), key: key('can') } });
  assert.equal((await second.j(`/files/${id}`, { method: 'DELETE' })).s, 403);
  assert.equal((await w.admin.j(`/admin/files/${id}/restore`, { body: {} })).s, 409);
  await w.admin.ok(`/files/${approved}`, { method: 'DELETE' });
  g.files.delete(w.file(approved).drive_id);
  assert.match((await w.admin.j(`/admin/files/${approved}/restore`, { body: {} })).error, /kalıcı silinmiş/);
  await w.ali.ok(`/files/${id}`, { method: 'DELETE' });
  const trash = (await w.admin.ok('/files?status=trash')).files;
  assert.ok(trash.find((f) => f.id === id).expires);
  w.run('UPDATE files SET drive_id=NULL WHERE id=?', id);
  assert.match((await w.admin.j(`/admin/files/${id}/restore`, { body: {} })).error, /süresi dolmuş/);
});

test('liste: birim, yıl, arama ve sayfalama', async () => {
  const w = await world();
  await w.upload(w.ali, 'yuzde%.jpg', { date: '2025-03-01', note: 'alt_cizgi' }); await w.upload(w.veli, 'diger.jpg', { date: '2026-03-01' });
  const names = async (q) => (await w.admin.ok('/files' + q)).files.map((f) => f.name);
  assert.deepEqual(await names('?unit=' + w.units[0].id), ['yuzde%.jpg']);
  assert.deepEqual(await names('?year=2026'), ['diger.jpg']);
  assert.deepEqual(await names('?q=%25'), ['yuzde%.jpg']);
  assert.deepEqual(await names('?q=t_c'), ['yuzde%.jpg']);
  assert.equal((await w.veli.ok('/files?unit=' + w.units[0].id)).files.length, 1, 'a unit user cannot pick another unit');
  const row = w.one('SELECT * FROM files LIMIT 1');
  for (let i = 0; i < 61; i++) w.run("INSERT INTO files(org_id,id,unit_id,user_id,name,mime,size,hash,note,event_date,status,created_at) VALUES(1,?,?,?,?,?,?,?,?,?,'approved',?)", randomUUID(), row.unit_id, row.user_id, 'n' + i, 'x/y', 1, 'h', '', '2026-01-01', i);
  const first = await w.admin.ok('/files'); assert.equal(first.files.length, 60); assert.equal(first.more, true);
  const rest = await w.admin.ok('/files?skip=60'); assert.equal(rest.files.length, 3); assert.equal(rest.more, false);
  const rep = await w.admin.ok('/admin/report?year=abc'); assert.equal(rep.year, localParts(Date.now(), 'Europe/London').date.slice(0, 4));
  assert.ok(rep.years.includes('2025'));
});

test('tutanak ve karar uçları: olmayan yöntem, eski sürüm ve sayfalama', async () => {
  const w = await world();
  const draft = (more = {}) => ({ id: randomUUID(), date: '2026-01-10', agenda: 'g', ...more });
  const id = (await w.ali.ok('/minutes', { body: draft({ decisions: Array.from({ length: 50 }, (_, i) => ({ text: 'k' + i })) }) })).id;
  const id2 = (await w.ali.ok('/minutes', { body: draft({ decisions: Array.from({ length: 12 }, (_, i) => ({ text: 'm' + i })) }) })).id;
  assert.equal((await w.ali.j(`/minutes/${id}`, { method: 'DELETE' })).s, 404);
  assert.equal((await w.ali.j('/decisions', { body: {} })).s, 404);
  const rev = async (m) => (await w.admin.ok(`/minutes/${m}`)).minute.rev;
  assert.equal((await w.admin.j(`/admin/minutes/${id}/approve`, { body: { rev: 'x' } })).s, 409);
  assert.equal((await w.admin.j(`/admin/minutes/${id}/reject`, { body: { rev: await rev(id), reason: 'x'.repeat(301) } })).s, 400);
  for (const m of [id, id2]) await w.admin.ok(`/admin/minutes/${m}/approve`, { body: { rev: await rev(m) } });
  const p1 = await w.veli.ok('/decisions'); assert.equal(p1.decisions.length, 60); assert.equal(p1.more, true);
  const p2 = await w.veli.ok('/decisions?skip=60'); assert.equal(p2.decisions.length, 2);
  const m = (await w.admin.ok(`/minutes/${id}`)).minute;
  assert.equal((await w.admin.j(`/minutes/${id}`, { body: { rev: m.rev, date: '2099-01-01', agenda: 'g' } })).s, 400);
  assert.equal((await w.admin.j('/minutes', { body: draft({ unit: 9999 }) })).s, 400);
  await w.admin.ok(`/decisions/${p1.decisions[0].id}`, { body: { done: true } });
  await w.admin.ok(`/decisions/${p1.decisions[0].id}`, { body: { done: true } });
  assert.equal((await w.admin.ok('/admin/log')).log.filter((l) => l.action === 'karar yapıldı').length, 1, 'no second entry');
});

test('yardımcılar: İngiltere yaz saatinde de son akşam 20:00; şifreleme geri açılır', async () => {
  const at = (iso) => new Date(lastEvening(Date.parse(iso), 'Europe/London')).toISOString();
  assert.equal(at('2026-01-10T21:30:00Z'), '2026-01-10T20:00:00.000Z');
  assert.equal(at('2026-07-10T21:30:00Z'), '2026-07-10T19:00:00.000Z');
  assert.equal(at('2026-03-29T10:00:00Z'), '2026-03-28T20:00:00.000Z', 'clocks went forward that night');
  assert.equal(at('2026-10-25T10:00:00Z'), '2026-10-24T19:00:00.000Z', 'clocks went back that night');
  const s = await seal('gizli', 'metin'); assert.notEqual(s, await seal('gizli', 'metin')); assert.equal(await unseal('gizli', s), 'metin');
  await assert.rejects(unseal('baska', s));
  assert.equal(sameText('a', 'ab'), false);
  assert.equal(cleanName(null), 'dosya');
});

test('kurumlar birbirinin hiçbir verisini göremez ve değiştiremez', async () => {
  const w = await world();
  // organisation A: a file, an approved board minute, the roster and the logo
  const marker = 'GIZLI-A';
  const fileId = await w.upload(w.ali, `${marker}.jpg`);
  await w.admin.ok('/admin/roster', { body: { rows: [{ title: 'Başkan', name: `${marker} Kişi` }] } });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(marker)]);
  assert.equal((await w.admin.req('/admin/logo', { raw: png })).status, 200);
  const minuteId = (await w.admin.ok('/minutes', { body: { id: randomUUID(), date: '2026-01-10', agenda: `${marker} gündem`, unit: w.units[0].id, decisions: [{ text: `${marker} karar` }] } })).id;
  await w.admin.ok(`/admin/minutes/${minuteId}/approve`, { body: { rev: (await w.admin.ok(`/minutes/${minuteId}`)).minute.rev } });
  const decisionId = w.one('SELECT id FROM decisions').id;

  // organisation B with its own admin, board and one unit that has the same name as one of A's
  w.run("INSERT INTO orgs(id,name) VALUES(2,'İkinci')");
  w.run("INSERT INTO units(org_id,name,board) VALUES(2,'Yönetim',1)");
  w.run('INSERT INTO units(org_id,name) VALUES(2,?)', w.units[0].name);
  const salt = 's';
  w.run("INSERT INTO users(org_id,username,name,role,salt,pass,must_change,created_at) VALUES(2,'bekir','Bekir','admin',?,?,0,0)", salt, await hmac(w.env.APP_SECRET, `${salt}:${key('b')}`));
  const b = w.client();
  assert.equal((await b.login('bekir', 'b')).s, 200);

  const seen = [];
  for (const path of ['/me', '/home', '/files', '/minutes', '/decisions', `/decisions?q=${marker}`, '/admin/overview', '/admin/users', '/admin/log', '/admin/report', '/admin/roster']) seen.push(await b.ok(path));
  assert.ok(!JSON.stringify(seen).includes(marker), 'B sees something of A');
  assert.equal((await b.req('/logo')).status, 204);

  const ali = w.one("SELECT id FROM users WHERE username='ali'").id, unit = w.units[0].id;
  const attempts = [
    [`/files/${fileId}/content`], [`/files/${fileId}/thumb`], [`/files/${fileId}`, { method: 'DELETE' }], [`/files/${fileId}/complete`, { body: {} }], [`/files/${fileId}/progress`, { body: {} }],
    [`/admin/files/${fileId}/approve`, { body: {} }], [`/admin/files/${fileId}/reject`, { body: {} }], [`/admin/files/${fileId}/restore`, { body: {} }],
    [`/minutes/${minuteId}`], [`/minutes/${minuteId}`, { body: { date: '2026-01-10', agenda: 'x', rev: 'r' } }], [`/admin/minutes/${minuteId}/delete`, { body: { rev: 'r' } }],
    [`/decisions/${decisionId}`, { body: { done: true } }],
    [`/admin/users/${ali}`, { body: { name: 'ele geçirildi', role: 'admin' } }], [`/admin/users/${ali}/password`, { body: { key: key('z') } }], [`/admin/users/${ali}/active`, { body: { active: false } }],
    [`/admin/units/${unit}`, { body: { name: 'değişti' } }],
    ['/admin/users', { body: { username: 'sizan', name: 'x', role: 'user', unit, key: key('z') } }],
    ['/minutes', { body: { id: randomUUID(), date: '2026-01-10', agenda: 'x', unit } }],
  ];
  const before = JSON.stringify([w.db.prepare('SELECT * FROM users WHERE org_id=1').all(), w.db.prepare('SELECT * FROM units WHERE org_id=1').all(), w.db.prepare('SELECT * FROM files').all(), w.db.prepare('SELECT * FROM minutes').all(), w.db.prepare('SELECT * FROM decisions').all()]);
  for (const [path, o] of attempts) assert.ok([400, 403, 404].includes((await b.req(path, o)).status), path);
  // B's own lists, logo and Drive connection replace nothing of A's
  await b.ok('/admin/roster', { body: { rows: [{ title: 'Başkan', name: 'B Kişi' }] } });
  assert.equal((await b.req('/admin/logo', { raw: png })).status, 200);
  await b.ok('/admin/logo', { method: 'DELETE' });
  assert.equal((await b.ok('/admin/overview')).google, null);
  const after = JSON.stringify([w.db.prepare('SELECT * FROM users WHERE org_id=1').all(), w.db.prepare('SELECT * FROM units WHERE org_id=1').all(), w.db.prepare('SELECT * FROM files').all(), w.db.prepare('SELECT * FROM minutes').all(), w.db.prepare('SELECT * FROM decisions').all()]);
  assert.equal(after, before);
  assert.equal((await w.admin.ok('/admin/roster')).rows[0].name, `${marker} Kişi`);
  assert.equal((await w.admin.req('/logo')).status, 200);
  assert.ok((await w.admin.ok('/admin/overview')).google);
  // the Google account A uses cannot be connected to B as well
  const { url } = await b.ok('/admin/google/start', { body: {} });
  const back = (await b.req('/google/callback?code=c&state=' + new URL(url).searchParams.get('state'))).headers.get('location');
  assert.match(decodeURIComponent(back), /başka bir kurumda/);
});

test('davet: tek kullanımlık, süreli, yalnız kurucu verir; yeni kurum boş ve ayrı başlar', async () => {
  const w = await world();
  assert.equal((await w.ali.j('/admin/invites', { body: {} })).s, 403);
  const { token } = await w.admin.ok('/admin/invites', { body: {} });
  const body = { invite: token, org: 'Yeni Dernek', kind: 'dernek', name: 'Can', username: 'can', key: key('c') };
  const c = w.client();
  assert.equal((await c.j('/join', { body: { ...body, invite: 'yanlis' } })).s, 403);
  assert.equal((await c.j('/join', { body: { ...body, username: 'admin' } })).s, 409);
  await c.ok('/join', { body });
  const me = await c.ok('/me');
  assert.deepEqual(me.org, { name: 'Yeni Dernek', kind: 'dernek', setupDone: false, board: 'Yönetim Kurulu', lesson: '' });
  assert.deepEqual(me.units, []);
  assert.equal(me.user.owner, false);
  assert.equal((await c.j('/admin/invites', { body: {} })).s, 403);
  assert.equal((await w.client().j('/join', { body: { ...body, username: 'can2' } })).s, 403, 'used once');
  await c.ok('/admin/org', { body: { org: 'Yeni Ad', kind: 'kurum', setupDone: true } });
  assert.equal((await c.ok('/me')).org.setupDone, true);
  assert.equal((await w.admin.ok('/me')).org.name, '');
  const old = await w.admin.ok('/admin/invites', { body: {} });
  w.run('UPDATE invites SET expires=1 WHERE used_at IS NULL');
  assert.equal((await w.client().j('/join', { body: { ...body, invite: old.token, username: 'can3' } })).s, 403, 'expired');
});

test('kurucu: sıfırlama bağlantısı, durdurma ve silme; kurum adları kuruma özel', async () => {
  const w = await world();
  const { token } = await w.admin.ok('/admin/invites', { body: {} });
  const can = w.client();
  await can.ok('/join', { body: { invite: token, org: 'Dernek', kind: 'dernek', name: 'Can', username: 'can', key: key('c') } });
  assert.deepEqual([(await can.ok('/me')).org.board, (await can.ok('/me')).org.lesson], ['Yönetim Kurulu', '']);
  assert.deepEqual([(await w.admin.ok('/me')).org.board, (await w.admin.ok('/me')).org.lesson], ['ŞYK', 'Rıdvan Dersi']);
  await can.ok('/admin/org', { body: { org: 'Dernek', kind: 'dernek', board: 'YK', lesson: 'Sohbet' } });
  await can.ok('/admin/org', { body: { org: 'Dernek', kind: 'dernek', setupDone: true } });
  assert.equal((await can.ok('/me')).org.lesson, 'Sohbet', 'absent labels are kept');
  assert.equal((await can.j('/admin/org', { body: { org: 'Dernek', board: ' ' } })).s, 400);

  // only the owner
  for (const [path, o] of [['/admin/platform/orgs'], ['/admin/platform/reset/1', { body: {} }], ['/admin/platform/orgs/1/suspend', { body: { on: true } }]]) {
    assert.equal((await can.j(path, o)).s, 403, path); assert.equal((await w.ali.j(path, o)).s, 403, path);
  }
  const { orgs } = await w.admin.ok('/admin/platform/orgs');
  const org = orgs.find((o) => o.name === 'Dernek'), canId = org.admins[0].id;
  assert.equal((await w.admin.j(`/admin/platform/reset/${w.one("SELECT id FROM users WHERE username='ali'").id}`, { body: {} })).s, 404, 'administrators only');

  const link = (await w.admin.ok(`/admin/platform/reset/${canId}`, { body: {} })).token, anon = w.client();
  assert.deepEqual(await anon.ok('/reset/info', { body: { token: link } }), { s: 200, username: 'can', name: 'Can' });
  await anon.ok('/reset', { body: { token: link, key: key('yeni') } });
  assert.equal((await anon.j('/reset', { body: { token: link, key: key('x') } })).s, 403, 'used once');
  assert.equal((await can.j('/me')).s, 401, 'old sessions end');
  assert.equal((await can.login('can', 'yeni')).s, 200);

  assert.equal((await w.admin.j('/admin/platform/orgs/1/suspend', { body: { on: true } })).s, 400, 'not the own organisation');
  await w.admin.ok(`/admin/platform/orgs/${org.id}/suspend`, { body: { on: true } });
  assert.equal((await can.j('/me')).s, 401);
  assert.equal((await can.login('can', 'yeni')).s, 403);
  assert.equal((await w.admin.j(`/admin/platform/orgs/${org.id}/delete`, { body: {} })).s, 409, 'not before 30 days');
  await w.admin.ok(`/admin/platform/orgs/${org.id}/suspend`, { body: { on: false } });
  assert.equal((await can.login('can', 'yeni')).s, 200);
  await w.admin.ok(`/admin/platform/orgs/${org.id}/suspend`, { body: { on: true } });
  w.run('UPDATE orgs SET suspended_at=1 WHERE id=?', org.id);
  await w.admin.ok(`/admin/platform/orgs/${org.id}/delete`, { body: {} });
  for (const t of ['users', 'units', 'log', 'org_settings']) assert.equal(w.one(`SELECT COUNT(*) n FROM ${t} WHERE org_id=?`, org.id).n, 0, t);
  assert.equal(w.one('SELECT COUNT(*) n FROM orgs').n, 1);
  assert.equal((await w.admin.ok('/me')).units.length, 4);
});

test('kurucu hesabı korunur; şifre değişince sıfırlama bağlantısı ölür', async () => {
  const w = await world();
  await w.admin.ok('/admin/users', { body: { name: 'İkinci', username: 'ikinci', role: 'admin', key: key('i') } });
  const two = w.client(); await two.login('ikinci', 'i');
  for (const [path, body] of [['/admin/users/1', { name: 'X', role: 'user', unit: 1 }], ['/admin/users/1/password', { key: key('z') }], ['/admin/users/1/active', { active: false }]]) {
    assert.equal((await two.j(path, { body })).s, 403, path);
  }
  const id = w.one("SELECT id FROM users WHERE username='ikinci'").id;
  const { token } = await w.admin.ok(`/admin/platform/reset/${id}`, { body: {} });
  await w.admin.ok(`/admin/users/${id}/password`, { body: { key: key('yeni') } });
  assert.equal((await w.client().j('/reset/info', { body: { token } })).s, 403);
});

test('onaylanan karar kurum ve yıl içinde numara alır; numara değişmez ve tekrar verilmez', async () => {
  const w = await world();
  const make = async (texts) => {
    const id = crypto.randomUUID();
    await w.admin.ok('/minutes', { body: { id, unit: 1, date: '2026-01-10', agenda: 'x', decisions: texts.map((t) => ({ text: t })) } });
    return { id, get: async () => (await w.admin.ok('/minutes/' + id)).minute };
  };
  const a = await make(['bir', 'iki']);
  assert.deepEqual((await a.get()).decisions.map((d) => d.num), ['', ''], 'not before approval');
  await w.admin.ok(`/admin/minutes/${a.id}/approve`, { body: { rev: (await a.get()).rev } });
  assert.deepEqual((await a.get()).decisions.map((d) => d.num), ['2026/1', '2026/2']);
  // drop the second, add another: the kept one keeps its number, the new one gets the next
  let m = await a.get();
  await w.admin.ok('/minutes/' + a.id, { body: { rev: m.rev, unit: 1, date: m.date, agenda: 'x', decisions: [{ id: m.decisions[0].id, text: 'bir', num: '1999/9' }, { text: 'üç' }] } });
  assert.deepEqual((await a.get()).decisions.map((d) => d.num), ['2026/1', '2026/3']);
  const b = await make(['dört']);
  await w.admin.ok(`/admin/minutes/${b.id}/approve`, { body: { rev: (await b.get()).rev } });
  assert.deepEqual((await b.get()).decisions.map((d) => d.num), ['2026/4']);
  assert.deepEqual((await w.admin.ok('/decisions?q=2026/3')).decisions.map((d) => d.text), ['üç']);
});

/* ---------- public/sw.js: files from the phone's Share menu ---------- */
/** The service worker in a context of its own, with an in-memory Cache API. full: how many files fit before the phone is full. */
function phone({ full = Infinity } = {}) {
  const boxes = new Map(), listeners = {}, origin = 'https://emanet.test';
  const caches = {
    has: async (n) => boxes.has(n), delete: async (n) => boxes.delete(n),
    open: async (n) => {
      if (!boxes.has(n)) boxes.set(n, new Map());
      const box = boxes.get(n), path = (k) => new URL(k.url || k, origin).pathname;
      return {
        put: async (k, r) => { if (box.size >= full) throw new Error('QuotaExceededError'); box.set(path(k), r); },
        match: async (k) => box.get(path(k))?.clone(), delete: async (k) => box.delete(path(k)),
        keys: async () => [...box.keys()].map((k) => ({ url: origin + k })),
      };
    },
  };
  const ctx = vm.createContext({ caches, Response: class extends Response { static redirect(u, s) { return Response.redirect(new URL(u, origin), s); } }, File, URL, Date, location: { origin },
    skipWaiting: () => 'skipped', clients: { claim: () => 'claimed' }, addEventListener: (n, f) => { listeners[n] = f; } });
  ctx.self = ctx;
  const run = (name) => { const file = new URL(`../public${name}`, import.meta.url); vm.runInContext(readFileSync(file, 'utf8'), ctx, { filename: file.href }); };
  ctx.importScripts = run; run('/sw.js');
  /** The worker's answer, or null when it leaves the request to the network. */
  const fetch = async (path, init) => { let given = null; listeners.fetch({ request: new Request(new URL(path, origin), init), respondWith: (r) => { given = r; } }); return given && (await given).headers.get('location').replace(origin, ''); };
  return { fetch, listeners, store: ctx.sharedStore };
}
const sharedForm = (...files) => { const f = new FormData(); for (const [name, body, type] of files) f.append('files', new File([body], name, { type })); return { method: 'POST', body: f }; };

test('paylaşılan dosyalar adı ve türüyle sırayla bekler; silinen ve süresi geçen kalmaz', async () => {
  const p = phone();
  assert.equal(await p.fetch('/paylas', sharedForm(['gezi günü.jpg', 'bir', 'image/jpeg'], ['not.txt', 'iki', 'text/plain'])), '/?paylas=tamam');
  const list = [...await p.store.list()];
  assert.deepEqual(list.map(({ file }) => [file.name, file.type, file.size]), [['gezi günü.jpg', 'image/jpeg', 3], ['not.txt', 'text/plain', 3]]);
  await p.store.remove(list[0].key); assert.deepEqual([...await p.store.list()].map((s) => s.file.name), ['not.txt']);
  const now = Date.now; Date.now = () => now() + 25 * 3600e3;
  try { assert.equal((await p.store.list()).length, 0); } finally { Date.now = now; }
  await p.store.clear(); assert.equal((await p.store.list()).length, 0);
});

test('paylaşım alınamazsa söylenir ve yarım liste kalmaz; başka hiçbir istek değiştirilmez', async () => {
  const p = phone({ full: 1 });
  assert.equal(await p.fetch('/paylas', sharedForm(['a.txt', 'a', 'text/plain'], ['b.txt', 'b', 'text/plain'])), '/?paylas=hata');
  assert.equal((await p.store.list()).length, 0, 'all or nothing');
  assert.equal(await p.fetch('/paylas', { method: 'POST', body: 'form değil' }), '/?paylas=hata');
  assert.equal(await p.fetch('/paylas', sharedForm(['bos.txt', '', 'text/plain'])), '/?paylas=bos');
  for (const [path, init] of [['/'], ['/paylas'], ['/api/files', { method: 'POST', body: '{}' }], ['https://baska.test/paylas', { method: 'POST' }]]) assert.equal(await p.fetch(path, init), null, path);
  assert.equal(p.listeners.install(), 'skipped');
  let waited; p.listeners.activate({ waitUntil: (x) => { waited = x; } }); assert.equal(waited, 'claimed');
});
