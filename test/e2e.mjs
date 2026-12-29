// node test/e2e.mjs  |  BIG_MB=300 ile büyük video denemesi
// LOCAL_WORKER=1: Worker Node içinde çalışır (kapsama ölçümü için, bkz. local.mjs)
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { g, server, SECRETS } from './fake-google.mjs';
import { Uploader } from '../public/upload.js';
import { openDb } from './local.mjs';
const LOCAL = !!process.env.LOCAL_WORKER;
const STATE = '/tmp/emanet-test', B = 'http://127.0.0.1:8799', PART = 5 << 20, BIG = +(process.env.BIG_MB || 40);
rmSync(STATE, { recursive: true, force: true });
const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
const wr = (...a) => execFileSync('npx', ['wrangler', ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const sql = (q) => { if (!LOCAL) return wr('d1', 'execute', 'emanet', '--local', '--persist-to', STATE, '--command', q); const db = openDb(STATE + '/db.sqlite', false); db.exec(q); db.close(); };
if (!LOCAL) wr('d1', 'migrations', 'apply', 'emanet', '--local', '--persist-to', STATE);
await new Promise((r) => server.listen(9911, r));
const vars = { APP_SECRET: 'x'.repeat(40), SETUP_KEY: 'kur', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: SECRETS.client, GOOGLE_AUTH_BASE: 'http://127.0.0.1:9911', GOOGLE_TOKEN_BASE: 'http://127.0.0.1:9911', GOOGLE_API_BASE: 'http://127.0.0.1:9911' };
const dev = LOCAL ? spawn(process.execPath, ['--disable-warning=ExperimentalWarning', new URL('./local.mjs', import.meta.url).pathname, '8799', STATE], { env: { ...env, ...vars }, detached: true }) : spawn('npx', ['wrangler', 'dev', '--port', '8799', '--test-scheduled', '--persist-to', STATE, ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { env: { ...env, HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '' }, detached: true });
let out = ''; dev.stdout.on('data', (d) => { out += d; }); dev.stderr.on('data', (d) => { out += d; });
const stop = () => { try { process.kill(-dev.pid); } catch {} server.close(); server.closeAllConnections(); };
for (let i = 0; i < 80; i++) { try { await fetch(B + '/api/setup'); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }

const seen = []; // every API response, to prove that Google secrets never reach a browser
const key = (u, p) => pbkdf2Sync(p, 'emanet:' + u, 210000, 32, 'sha256').toString('hex');
class Client {
  async req(path, { method, body, raw, headers } = {}) {
    const r = await fetch(B + '/api' + path, { method: method || (body ? 'POST' : 'GET'), redirect: 'manual', headers: { 'x-emanet': '1', cookie: this.c || '', ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers }, body: raw ? body : body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) this.c = sc.split(';')[0];
    seen.push(JSON.stringify([...r.headers]) + ((r.headers.get('content-type') || '').startsWith('application/json') ? await r.clone().text() : ''));
    return r;
  }
  async j(path, o) { const r = await this.req(path, o); return { s: r.status, ...(await r.json()) }; }
  async ok(path, o) { const r = await this.j(path, o); assert.equal(r.s, 200, `${path}: ${JSON.stringify(r)}`); return r; }
  login(u, p) { return this.j('/login', { body: { username: u, key: key(u, p) } }); }
  async init(buf, name, extra = {}) { return this.j('/files', { body: { name, size: buf.length, mime: 'image/jpeg', hash: createHash('sha256').update(buf).digest('hex'), ...extra } }); }
  /** What the browser does: chunks go straight to Google, not through the Worker. */
  async send(u, buf, to = buf.length) {
    for (let at = u.offset; at < to; at += PART) {
      const end = Math.min(at + PART, buf.length);
      const r = await fetch(u.url, { method: 'PUT', headers: { 'content-range': `bytes ${at}-${end - 1}/${buf.length}` }, body: buf.subarray(at, end) });
      assert.ok([200, 308].includes(r.status), `chunk ${r.status}`); await r.arrayBuffer();
    }
  }
  async upload(buf, name, extra) {
    const u = await this.init(buf, name, extra); assert.equal(u.s, 200, JSON.stringify(u));
    if (!u.done) await this.send(u, buf);
    await this.ok(`/files/${u.id}/complete`, { body: {} }); return u.id;
  }
}
const approve = async (c, id) => { const r = await c.ok(`/admin/files/${id}/approve`, { body: {} }); assert.ok(r.done); };
const connect = async (c) => { const { url } = await c.ok('/admin/google/start', { body: {} }); assert.ok((await c.req('/google/callback?code=c&state=' + new URL(url).searchParams.get('state'))).headers.get('location').endsWith('google=ok')); };
const disconnect = () => sql("DELETE FROM org_settings WHERE k IN ('google_refresh','google_access')");
const folderPath = (f) => f ? [...folderPath(g.files.get(f.parents?.[0])), f.name] : [];
const statusOf = async (c, id) => (await c.ok('/files')).files.find((f) => f.id === id)?.status;
const cron = () => fetch(B + '/cdn-cgi/handler/scheduled');
let n = 0; const t = async (name, fn) => { const a = Date.now(); await fn(); n++; console.log(`✓ ${name} (${Date.now() - a} ms)`); };
const admin = new Client(), ali = new Client(), veli = new Client(), anon = new Client();
const drv = (name) => [...g.files.values()].filter((f) => f.name === name);
let unit, a1; const can = new Client();
try {
  await t('kurulum: yanlış anahtar geçmez, ikinci kez yapılamaz', async () => {
    const b = { username: 'latif', name: 'Latif', key: key('latif', 'gizli-123') };
    assert.equal((await admin.j('/setup', { body: { ...b, setup: 'x' } })).s, 403);
    await admin.ok('/setup', { body: { ...b, setup: 'kur' } });
    assert.equal((await anon.j('/setup', { body: { ...b, username: 'kotu', setup: 'kur' } })).s, 409);
  });
  await t('kullanıcı ekleme ve zorunlu şifre değişikliği', async () => {
    unit = (await admin.ok('/me')).units;
    for (const [u, k] of [['ali', 0], ['veli', 1]]) await admin.ok('/admin/users', { body: { username: u, name: u, role: 'user', unit: unit[k].id, key: key(u, 'gecici') } });
    for (const [c, u] of [[ali, 'ali'], [veli, 'veli']]) {
      assert.equal((await c.login(u, 'gecici')).s, 200); assert.equal((await c.j('/files')).s, 403);
      await c.ok('/password', { body: { old: key(u, 'gecici'), key: key(u, 'yenisifre') } }); await c.ok('/files');
    }
  });
  await t('yetki: oturumsuz, başlıksız ve yönetici olmayan reddedilir', async () => {
    assert.equal((await anon.j('/files')).s, 401); assert.equal((await ali.j('/admin/users')).s, 403);
    assert.equal((await ali.j('/files', { body: {}, headers: { 'x-emanet': '' } })).s, 403);
  });
  await t('Drive bağlı değilken yükleme açık Türkçe hata verir, kayıt açılmaz', async () => {
    const r = await ali.init(randomBytes(100), 'once.jpg'); assert.equal(r.s, 409); assert.equal(r.code, 'google'); assert.match(r.error, /Google Drive henüz bağlı değil/); assert.ok(!r.url);
    assert.equal((await admin.ok('/admin/overview')).used, 0);
  });
  await t('Google bağlama; sahte state reddedilir', async () => {
    const { url } = await admin.ok('/admin/google/start', { body: {} }); const u = new URL(url);
    assert.equal(u.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file');
    assert.ok(!(await admin.req('/google/callback?code=c&state=sahte')).headers.get('location').endsWith('=ok'));
    assert.ok((await admin.req('/google/callback?code=c&state=' + u.searchParams.get('state'))).headers.get('location').endsWith('google=ok'));
    assert.equal((await admin.ok('/admin/overview')).google, 'cami@example.org');
  });
  await t('yükleme doğrudan Bekleyen klasörüne gider; adres tarayıcının Origin adresiyle açılır', async () => {
    const b = randomBytes(12000), u = await ali.init(b, 'a1.jpg', { note: 'Açılış' }); assert.equal(u.s, 200);
    assert.equal([...g.sessions.values()].at(-1).origin, B); assert.ok(!u.url.includes('SECRET'));
    const pre = await fetch(u.url, { method: 'OPTIONS', headers: { origin: B } }); assert.equal(pre.headers.get('access-control-allow-origin'), B);
    await ali.send(u, b); await ali.ok(`/files/${u.id}/complete`, { body: {} }); await ali.ok(`/files/${u.id}/complete`, { body: {} }); a1 = u.id;
    assert.deepEqual(folderPath(drv('a1.jpg')[0]), ['Emanet', 'Bekleyen', 'a1.jpg']); assert.equal(await statusOf(admin, a1), 'pending');
  });
  await t('Drive bağlı değilken onay açık hata verir', async () => {
    disconnect(); const r = await admin.j(`/admin/files/${a1}/approve`, { body: {} }); assert.equal(r.s, 409); assert.equal(r.code, 'google');
    assert.equal(await statusOf(admin, a1), 'pending'); await connect(admin);
  });
  await t('onay: Emanet / yıl / birim klasörüne gider', async () => {
    await approve(admin, a1); const f = drv('a1.jpg')[0], u = g.files.get(f.parents[0]), y = g.files.get(u.parents[0]), r = g.files.get(y.parents[0]);
    assert.deepEqual([r.name, y.name, u.name], ['Emanet', String(new Date().getFullYear()), unit[0].name]);
    assert.match(f.description, /Yükleyen: ali/);
  });
  await t('başka birim dosyayı göremez, açamaz, silemez', async () => {
    assert.equal((await veli.ok('/files')).files.length, 0);
    for (const p of ['content', 'thumb']) assert.equal((await veli.req(`/files/${a1}/${p}`)).status, 404);
    assert.equal((await veli.j(`/files/${a1}`, { method: 'DELETE' })).s, 404);
  });
  await t('aynı dosya uyarısı: farklı adla yakalar; ikisini tut; yerine koy', async () => {
    const b = randomBytes(9000), x = await ali.upload(b, 'ilk.jpg'); await approve(admin, x);
    const d = await ali.init(b, 'baska-ad.jpg'); assert.equal(d.s, 409); assert.equal(d.duplicate.name, 'ilk.jpg');
    await approve(admin, await ali.upload(b, 'iki.jpg', { duplicate: 'keep' })); assert.ok(!drv('ilk.jpg')[0].trashed);
    await approve(admin, await ali.upload(b, 'uc.jpg', { duplicate: 'replace' })); assert.ok(drv('iki.jpg')[0].trashed); assert.ok(!drv('ilk.jpg')[0].trashed);
    assert.equal((await veli.init(b, 'hac.jpg')).s, 200);
  });
  await t('yarım kalan yükleme kaldığı yerden sürer; eksikken bitmez', async () => {
    const b = randomBytes(PART * 2 + 777), u = await ali.init(b, 'yarim.mp4'); await ali.send(u, b, PART);
    assert.equal((await ali.j(`/files/${u.id}/complete`, { body: {} })).s, 409);
    const v = await ali.init(b, 'yarim.mp4'); assert.equal(v.id, u.id); assert.equal(v.url, u.url); assert.equal(v.offset, PART);
    assert.equal((await ali.ok(`/files/${u.id}/progress`, { body: {} })).offset, PART);
    const id = await ali.upload(b, 'yarim.mp4'); const back = Buffer.from(await (await ali.req(`/files/${id}/content`)).arrayBuffer()); assert.ok(back.equals(b));
    const part = await ali.req(`/files/${id}/content`, { headers: { range: 'bytes=5242870-5242899' } }); assert.equal(part.status, 206); assert.ok(Buffer.from(await part.arrayBuffer()).equals(b.subarray(5242870, 5242900)));
    assert.ok(Buffer.from(await (await admin.req(`/files/${id}/content?download`)).arrayBuffer()).equals(b));
  });
  await t(`${BIG} MB video: uygulamanın kendi yükleyicisi, kopma ve oturum kaybı`, async () => {
    const b = randomBytes(BIG << 20), real = globalThis.fetch, urls = new Set(); g.puts = 0; g.maxChunk = 0;
    // The browser code from public/upload.js, with a fetch that adds the site address and cookie.
    globalThis.fetch = async (url, o = {}) => {
      if (!String(url).startsWith('/api')) { if (String(url).includes('/sess/')) urls.add(url); return real(url, o); }
      return ali.req(url.slice(4), { method: o.method, raw: true, body: o.body, headers: o.headers });
    };
    const up = new Uploader(() => {}); g.dropNext = 1; g.loseAt = 3;
    try {
      up.add([Object.assign(new Blob([b], { type: 'video/mp4' }), { name: 'buyuk.mp4' })], { note: '', date: '' });
      for (let i = 0; i < 600 && up.busy(); i++) await new Promise((r) => setTimeout(r, 100));
    } finally { globalThis.fetch = real; }
    assert.equal(up.items[0].state, 'done', up.items[0].error); assert.equal(urls.size, 2, 'lost session must be replaced');
    const f = drv('buyuk.mp4'); assert.equal(f.length, 1); assert.equal(f[0].sha, createHash('sha256').update(b).digest('hex'));
    await approve(admin, (await admin.ok('/files?q=buyuk')).files[0].id); assert.deepEqual(folderPath(drv('buyuk.mp4')[0]).slice(0, 3), ['Emanet', String(new Date().getFullYear()), unit[0].name]);
    console.log(`  ${g.puts} parça, en büyük ${g.maxChunk >> 20} MB, özet birebir aynı`);
  });
  await t('başka birim ve başka kullanıcı yükleme adresini alamaz, başkasının yüklemesine dokunamaz', async () => {
    await admin.ok('/admin/users', { body: { username: 'can', name: 'can', role: 'user', unit: unit[0].id, key: key('can', 'gecici') } });
    await can.login('can', 'gecici'); await can.ok('/password', { body: { old: key('can', 'gecici'), key: key('can', 'yenisifre') } });
    const b = randomBytes(PART + 5), u = await ali.init(b, 'gizli.mp4'); await ali.send(u, b, PART);
    for (const [c, code] of [[veli, 404], [can, 409], [admin, 409]]) {
      for (const r of [await c.j(`/files/${u.id}/progress`, { body: {} }), await c.j(`/files/${u.id}/thumb`, { method: 'PUT', raw: true, body: Buffer.from('x') })]) { assert.equal(r.s, code); assert.ok(!r.url); }
      assert.equal((await c.j(`/files/${u.id}/complete`, { body: {} })).s, code === 409 ? 404 : code);
    }
    for (const c of [veli, can]) { const o = await c.init(b, 'gizli.mp4'); assert.notEqual(o.id, u.id); assert.notEqual(o.url, u.url); }
    assert.equal((await anon.j(`/files/${u.id}/progress`, { body: {} })).s, 401);
    for (const c of [ali, veli]) assert.ok(!JSON.stringify((await c.ok('/files')).files).includes('/sess/'));
  });
  await t('istemci rastgele Drive dosyasını kaydedemez; Drive bilgisi tutmayan yükleme reddedilir', async () => {
    const victim = drv('buyuk.mp4')[0], before = JSON.stringify([victim.parents, !!victim.trashed]);
    const empty = await ali.init(randomBytes(3000), 'bos.jpg');
    assert.equal((await ali.j(`/files/${empty.id}/complete`, { body: { driveId: victim.id, drive_id: victim.id } })).s, 409);
    const cases = [['klasor.jpg', (f) => { f.parents = ['baska']; }, true], ['boyut.jpg', (f) => { f.size += 1; }, true], ['kimlik.jpg', (f) => { f.appProperties = { emanetId: 'baska' }; }, false]];
    for (const [name, tamper, trashed] of cases) {
      const b = randomBytes(3000), u = await ali.init(b, name); await ali.send(u, b); const f = drv(name)[0]; tamper(f);
      const r = await ali.j(`/files/${u.id}/complete`, { body: { driveId: victim.id } }); assert.equal(r.s, 409); assert.equal(r.code, 'verify');
      assert.equal(await statusOf(admin, u.id), undefined); assert.equal((await admin.j(`/admin/files/${u.id}/approve`, { body: {} })).s, 409); assert.equal(!!f.trashed, trashed, name);
    }
    assert.equal(JSON.stringify([victim.parents, !!victim.trashed]), before);
  });
  await t('bekleyen dosyayı yükleyen ve yönetici görür; silince çöpe gider, geri alınca Bekleyen\'de kalır', async () => {
    const b = randomBytes(4000), u = await ali.init(b, 'bekler.jpg'); await ali.send(u, b);
    await ali.ok(`/files/${u.id}/thumb`, { method: 'PUT', raw: true, body: Buffer.from('küçük') }); await ali.ok(`/files/${u.id}/complete`, { body: {} });
    for (const c of [ali, admin]) { assert.equal((await c.req(`/files/${u.id}/content`)).status, 200); assert.equal(await (await c.req(`/files/${u.id}/thumb`)).text(), 'küçük'); }
    assert.equal((await veli.req(`/files/${u.id}/content`)).status, 404); assert.equal((await veli.req(`/files/${u.id}/thumb`)).status, 404);
    await ali.ok(`/files/${u.id}`, { method: 'DELETE' }); assert.ok(drv('bekler.jpg')[0].trashed); assert.ok((await admin.ok('/files?status=trash')).files.some((f) => f.id === u.id));
    await admin.ok(`/admin/files/${u.id}/restore`, { body: {} }); assert.ok(!drv('bekler.jpg')[0].trashed); assert.equal(await statusOf(ali, u.id), 'pending');
    assert.equal(folderPath(drv('bekler.jpg')[0])[1], 'Bekleyen');
    g.failPatch = true; assert.equal((await admin.j(`/admin/files/${u.id}/approve`, { body: {} })).s, 502); assert.equal((await ali.j(`/files/${u.id}`, { method: 'DELETE' })).s, 502); g.failPatch = false;
    assert.equal(await statusOf(ali, u.id), 'pending'); await approve(admin, u.id);
  });
  await t('bekleme sınırı ve dolu Drive yüklemeyi durdurur', async () => {
    sql(`UPDATE files SET size=size+9500000000 WHERE name='gizli.mp4' AND user_id=(SELECT id FROM users WHERE username='ali')`);
    let r = await ali.init(randomBytes(100), 'sinir.jpg'); assert.equal(r.s, 507); assert.match(r.error, /Bekleme alanı dolu/);
    sql(`UPDATE files SET size=size-9500000000 WHERE name='gizli.mp4' AND user_id=(SELECT id FROM users WHERE username='ali')`);
    g.quota = 50; r = await ali.init(randomBytes(100), 'sinir.jpg'); assert.equal(r.s, 507); assert.match(r.error, /Drive'da yeterli yer yok/); g.quota = 15e9;
  });
  await t('silme Drive çöpüne taşır, geri alma çalışır, günlük özet akşam çıkar', async () => {
    await ali.ok(`/files/${a1}`, { method: 'DELETE' }); assert.ok(drv('a1.jpg')[0].trashed);
    sql("UPDATE log SET at=at-86400000 WHERE action='sildi'"); const s = (await admin.ok('/admin/overview')).summary; assert.ok(s.items.some((i) => i.user === 'ali' && i.detail === 'a1.jpg'));
    await admin.ok('/admin/summary/ack', { body: { until: s.until } }); assert.equal((await admin.ok('/admin/overview')).summary.items.length, 0);
    await admin.ok(`/admin/files/${a1}/restore`, { body: {} }); assert.ok(!drv('a1.jpg')[0].trashed);
  });
  await t('geri çevirme sebebi görünür', async () => {
    const id = await ali.upload(randomBytes(5000), 'bulanik.jpg'); await admin.ok(`/admin/files/${id}/reject`, { body: { reason: 'Bulanık' } });
    assert.equal((await ali.ok('/files')).files.find((f) => f.id === id).reason, 'Bulanık'); assert.equal((await ali.req(`/files/${id}/content`)).status, 404);
    assert.ok(drv('bulanik.jpg')[0].trashed);
  });
  await t('30 günü dolan bekleyen silinir, yenisi kalır', async () => {
    const o = await ali.upload(randomBytes(5000), 'eski.jpg'), y = await ali.upload(randomBytes(5000), 'yeni.jpg'); sql(`UPDATE files SET created_at=created_at-31*86400000 WHERE id='${o}'`);
    await cron(); assert.equal((await ali.req(`/files/${o}/content`)).status, 404); assert.equal((await ali.req(`/files/${y}/content`)).status, 200);
    assert.ok(drv('eski.jpg')[0].trashed); assert.ok(!drv('yeni.jpg')[0].trashed);
  });
  await t('tamamlanmadan bırakılan yüklemeler 5 gün sonra temizlenir', async () => {
    const full = randomBytes(3000), half = randomBytes(PART + 9), x = await ali.init(full, 'sahipsiz.jpg'), y = await ali.init(half, 'yarida.mp4'); await ali.send(x, full); await ali.send(y, half, PART);
    sql(`UPDATE files SET created_at=created_at-6*86400000 WHERE id IN ('${x.id}','${y.id}')`); await cron();
    assert.ok(drv('sahipsiz.jpg')[0].trashed); assert.ok(!g.sessions.has(y.url.split('/').pop())); assert.equal((await ali.j(`/files/${x.id}/complete`, { body: {} })).s, 409);
  });
  await t('zararlı HTML/SVG tarayıcıda açılmaz, indirilir', async () => {
    for (const mime of ['text/html', 'image/svg+xml', 'video/x+xml', 'image/png+xml']) { const id = await ali.upload(randomBytes(300), 'x.html', { mime }); const r = await ali.req(`/files/${id}/content`); assert.equal(r.headers.get('content-type'), 'application/octet-stream'); assert.match(r.headers.get('content-disposition'), /^attachment/); await r.arrayBuffer(); }
  });
  await t('iptal edilen Google izni anlaşılır hata verir', async () => {
    const id = await ali.upload(randomBytes(4000), 'z.jpg'); sql("DELETE FROM org_settings WHERE k='google_access'"); g.revoke = true; const r = await admin.j(`/admin/files/${id}/approve`, { body: {} }); assert.equal(r.code, 'google'); assert.equal((await ali.init(randomBytes(10), 'q.jpg')).code, 'google'); g.revoke = false; assert.equal(await statusOf(admin, id), 'pending'); await approve(admin, id);
  });
  /* ---------- toplantılar ---------- */
  let m1, d1, d2;
  const get = async (c, id) => (await c.ok(`/minutes/${id}`)).minute;
  const minuteIds = async (c) => (await c.ok('/minutes')).minutes.map((m) => m.id);
  const decisions = async (c, q = '') => (await c.ok('/decisions' + q)).decisions;
  const decide = async (id, action = 'approve', body = {}) => admin.j(`/admin/minutes/${id}/${action}`, { body: { rev: (await get(admin, id)).rev, ...body } });
  const draft = (extra = {}) => ({ id: randomUUID(), date: '2026-01-15', attendees: 'GİZLİKATILIMCI\nAyşe', agenda: 'GİZLİGÜNDEM', notes: 'GİZLİNOT <img src=x onerror=alert(1)>', decisions: [{ text: 'İSKELE kurulacak', owner: 'Işık Şahin', due: '2026-02-01' }, { text: 'Halı yıkanacak', owner: '', due: '' }, { text: '', owner: '', due: '' }], ...extra });
  await t('tutanak: birim kullanıcısı yalnız kendi birimine yazar; geçersiz veri reddedilir', async () => {
    assert.equal((await anon.j('/minutes')).s, 401); assert.equal((await anon.j('/decisions')).s, 401);
    assert.equal((await ali.j('/minutes', { body: draft(), headers: { 'x-emanet': '' } })).s, 403);
    assert.equal((await ali.j('/minutes', { body: draft({ unit: unit[1].id }) })).s, 403);
    for (const bad of [{ date: '15.01.2026' }, { date: '2099-01-01' }, { notes: 'x'.repeat(10001) }, { decisions: [{ owner: 'sahipsiz' }] }, { decisions: [{ text: 'a', due: 'yarın' }] }, { decisions: Array(51).fill({ text: 'a' }) }, { attendees: '', agenda: '', notes: '', decisions: [] }, { id: 'x' }]) assert.equal((await ali.j('/minutes', { body: draft(bad) })).s, 400, JSON.stringify(bad).slice(0, 60));
    assert.equal((await admin.j('/minutes', { body: draft() })).s, 400, 'admin must choose a unit');
    const d = draft(); m1 = (await ali.ok('/minutes', { body: d })).id; assert.equal(m1, d.id);
    const again = await ali.j('/minutes', { body: d }); assert.equal(again.s, 409); assert.equal(again.code, 'exists');
    assert.equal((await veli.j('/minutes', { body: d })).s, 409); assert.equal((await get(ali, m1)).decisions.length, 2);
  });
  await t('tutanak: onaylanmadan yalnız yazan ve yönetici görür', async () => {
    for (const c of [ali, admin]) { assert.ok((await minuteIds(c)).includes(m1)); assert.equal((await get(c, m1)).status, 'pending'); }
    for (const c of [veli, can]) { assert.ok(!(await minuteIds(c)).includes(m1)); assert.equal((await c.j(`/minutes/${m1}`)).s, 404); assert.equal((await c.j(`/minutes/${m1}`, { body: draft() })).s, 404); }
    for (const c of [ali, veli, can, admin]) assert.equal((await decisions(c)).length, 0);
    assert.equal((await admin.ok('/admin/overview')).minutes, 1);
    const id = (await get(ali, m1)).decisions[0].id;
    for (const c of [ali, admin, veli]) assert.equal((await c.j(`/decisions/${id}`, { body: { done: true } })).s, 404);
  });
  await t('tutanak: yönetici olmayan onaylayamaz; geri çevrilen sebebiyle görünür, düzeltilip yeniden gönderilir', async () => {
    const { rev } = await get(ali, m1);
    for (const c of [ali, veli, can]) for (const a of ['approve', 'reject']) assert.equal((await c.j(`/admin/minutes/${m1}/${a}`, { body: { rev, reason: 'x' } })).s, 403);
    assert.equal((await decide(m1, 'reject')).s, 400, 'reason required');
    assert.equal((await decide(m1, 'reject', { reason: 'Eksik' })).s, 200);
    let m = await get(ali, m1); assert.equal(m.status, 'rejected'); assert.equal(m.reason, 'Eksik'); assert.equal(m.canEdit, true);
    assert.equal((await can.j(`/minutes/${m1}`)).s, 404); assert.equal((await decide(m1)).s, 409);
    assert.equal((await ali.j(`/minutes/${m1}`, { body: { ...draft(), rev: 'eski' } })).s, 409);
    assert.equal((await ali.j(`/minutes/${m1}`, { body: { ...draft(), unit: unit[1].id, rev: m.rev } })).s, 403);
    await ali.ok(`/minutes/${m1}`, { body: { ...draft(), decisions: m.decisions, rev: m.rev } });
    m = await get(ali, m1); assert.equal(m.status, 'pending'); assert.equal(m.reason, null);
  });
  await t('tutanak: yönetici yalnız gördüğü hâli onaylayabilir', async () => {
    const seenByAdmin = (await get(admin, m1)).rev, m = await get(ali, m1);
    await ali.ok(`/minutes/${m1}`, { body: { ...draft(), decisions: m.decisions, rev: m.rev } });
    const r = await admin.j(`/admin/minutes/${m1}/approve`, { body: { rev: seenByAdmin } }); assert.equal(r.s, 409); assert.equal(r.code, 'stale');
    assert.equal((await decide(m1)).s, 200); assert.equal((await get(admin, m1)).status, 'approved'); assert.equal((await decide(m1)).s, 409);
  });
  await t('tutanak: onaylanan tutanağın tamamını yalnız o birim ve yönetici görür', async () => {
    for (const c of [ali, can, admin]) { assert.equal((await get(c, m1)).attendees, 'GİZLİKATILIMCI\nAyşe'); assert.ok((await minuteIds(c)).includes(m1)); }
    assert.equal((await veli.j(`/minutes/${m1}`)).s, 404); assert.ok(!(await minuteIds(veli)).includes(m1));
  });
  await t('kararlar: herkes görür, tutanaktan başka hiçbir şey sızmaz', async () => {
    const other = await decisions(veli); assert.equal(other.length, 2); [d1, d2] = other.map((d) => d.id);
    assert.deepEqual(Object.keys(other[0]).sort(), ['date', 'done', 'due', 'id', 'num', 'owner', 'text', 'unit']);
    assert.equal(other[0].text, 'İSKELE kurulacak', 'dated decisions first'); assert.equal(other[0].unit, unit[0].name);
    assert.ok(!JSON.stringify(other).includes('GİZLİ')); assert.ok(!JSON.stringify(other).includes(m1));
    for (const w of ['GİZLİ', 'gizlinot', 'Ayşe', '%']) assert.equal((await decisions(veli, '?q=' + encodeURIComponent(w))).length, 0, w);
    for (const w of ['iskele', 'ışık ŞAHİN']) assert.equal((await decisions(veli, '?q=' + encodeURIComponent(w))).length, 1, w);
    assert.equal((await decisions(veli, '?q=' + encodeURIComponent(unit[0].name.toLocaleLowerCase('tr')))).length, 2);
    assert.equal((await decisions(can))[0].minute, m1);
    for (const w of ['ş'.repeat(60), "x' OR 1=1 --", '_']) assert.equal((await decisions(veli, '?q=' + encodeURIComponent(w))).length, 0, w);
  });
  await t('kararlar: yapıldı/yeniden aç yalnız o birim ve yönetici', async () => {
    assert.equal((await veli.j(`/decisions/${d1}`, { body: { done: true } })).s, 403);
    assert.equal((await ali.j(`/decisions/${d1}`, { body: { done: 'evet' } })).s, 400);
    await can.ok(`/decisions/${d1}`, { body: { done: true } });
    assert.equal((await decisions(veli)).length, 1); assert.equal((await decisions(veli, '?status=done'))[0].id, d1);
    await admin.ok(`/decisions/${d1}`, { body: { done: false } }); assert.equal((await decisions(veli)).length, 2);
    await ali.ok(`/decisions/${d2}`, { body: { done: true } });
  });
  await t('tutanak: yalnız yönetici siler; silinen hiçbir yerde görünmez', async () => {
    const id = randomUUID();
    await ali.ok('/minutes', { body: { id, date: '2026-01-05', agenda: 'silinecek gündem', decisions: [{ text: 'silinecek karar' }] } });
    let m = (await admin.ok(`/minutes/${id}`)).minute;
    await admin.ok(`/admin/minutes/${id}/approve`, { body: { rev: m.rev } });
    m = (await admin.ok(`/minutes/${id}`)).minute;
    assert.equal((await ali.j(`/admin/minutes/${id}/delete`, { body: { rev: m.rev } })).s, 403);
    assert.equal((await admin.j(`/admin/minutes/${id}/delete`, { body: { rev: 'eski' } })).s, 409);
    await admin.ok(`/admin/minutes/${id}/delete`, { body: { rev: m.rev } });
    for (const who of [admin, ali]) {
      assert.equal((await who.j(`/minutes/${id}`)).s, 404);
      assert.ok(!(await who.ok('/minutes')).minutes.some((x) => x.id === id));
      assert.equal((await who.ok('/decisions?q=silinecek')).decisions.length, 0);
    }
    assert.equal((await admin.j(`/decisions/${m.decisions[0].id}`, { body: { done: true } })).s, 404);
    assert.ok((await admin.ok('/admin/log')).log.some((l) => l.action === 'tutanak sildi'));
  });
  await t('tutanak: onaylananı yalnız yönetici düzenler; işaretler ve kimlikler korunur', async () => {
    let m = await get(ali, m1); assert.equal(m.canEdit, false);
    const before = m.decisions;
    for (const [c, code] of [[ali, 403], [can, 403], [veli, 404]]) assert.equal((await c.j(`/minutes/${m1}`, { body: { ...draft(), rev: m.rev } })).s, code);
    const stale = (await get(admin, m1)).rev; await ali.ok(`/decisions/${d1}`, { body: { done: true } });
    assert.equal((await admin.j(`/minutes/${m1}`, { body: { ...draft(), rev: stale } })).s, 409, 'a newer mark is not overwritten');
    m = await get(admin, m1); await admin.ok(`/minutes/${m1}`, { body: { ...draft(), notes: 'düzeltildi', decisions: m.decisions, rev: m.rev } });
    m = await get(admin, m1); assert.equal(m.status, 'approved'); assert.equal(m.notes, 'düzeltildi'); assert.deepEqual(m.decisions.map((d) => [d.id, d.done]), before.map((d) => [d.id, true]));
  });
  await t('tutanak: başka tutanağın karar kimliği ele geçirilemez; 50 karar tek istekte', async () => {
    const id = (await veli.ok('/minutes', { body: draft({ decisions: [{ id: d1, text: 'ele geçirme', done: true }] }) })).id;
    assert.notEqual((await get(veli, id)).decisions[0].id, d1); assert.equal((await get(admin, m1)).decisions[0].text, 'İSKELE kurulacak');
    assert.equal((await ali.j(`/minutes/${id}`)).s, 404);
    const big = (await admin.ok('/minutes', { body: draft({ unit: unit[1].id, decisions: Array.from({ length: 50 }, (_, i) => ({ text: 'madde ' + i })) }) })).id;
    assert.equal((await get(admin, big)).decisions.length, 50); assert.equal((await decide(big)).s, 200);
    assert.equal((await get(veli, big)).decisions[49].text, 'madde 49'); assert.equal((await ali.j(`/minutes/${big}`)).s, 404);
    const all = (await admin.ok('/admin/log')).log.map((l) => l.action);
    for (const a of ['tutanak yazdı', 'tutanak onayladı', 'tutanak düzenledi', 'karar yapıldı', 'kararı yeniden açtı']) assert.ok(all.includes(a), a);
  });
  await t('ana sayfa sayıları: açık kararları herkes sayar, gecikeni yalnız işaretleyebilen', async () => {
    assert.equal((await anon.j('/home')).s, 401);
    const before = { a: await admin.ok('/home'), mine: await ali.ok('/home'), other: await veli.ok('/home') };
    const id = (await admin.ok('/minutes', { body: draft({ unit: unit[1].id, decisions: [{ text: 'gecikmiş', due: '2026-01-20' }, { text: 'ileride', due: '2099-01-01' }, { text: 'tarihsiz' }, { text: 'bitmiş', due: '2026-01-20', done: true }] }) })).id;
    assert.deepEqual(await admin.ok('/home'), before.a, 'unapproved minutes are not counted');
    assert.equal((await decide(id)).s, 200);
    const a = await admin.ok('/home'), mine = await ali.ok('/home'), other = await veli.ok('/home');
    assert.deepEqual(Object.keys(a).sort(), ['open', 'overdue', 's']);
    for (const [now, was] of [[a, before.a], [mine, before.mine], [other, before.other]]) assert.equal(now.open, was.open + 3);
    assert.equal(a.overdue, before.a.overdue + 1); assert.equal(other.overdue, before.other.overdue + 1); assert.equal(mine.overdue, before.mine.overdue, 'another unit');
    await admin.ok(`/admin/minutes/${id}/delete`, { body: { rev: (await get(admin, id)).rev } });
    assert.deepEqual(await admin.ok('/home'), before.a, 'deleted minutes are not counted');
  });
  /* ---------- the board (ŞYK) ---------- */
  let board, yk, ykd;
  const me = (c) => c.ok('/me');
  const byText = async (c, q = '') => Object.fromEntries((await decisions(c, q)).map((d) => [d.text, d]));
  await t('ŞYK: yalnız tutanakta var; dosya, hesap, rapor ve birim yönetiminde yok', async () => {
    const a = await me(admin); board = a.board; assert.equal(board.name, 'Şube Yönetim Kurulu (ŞYK)');
    assert.ok(!a.units.some((u) => u.id === board.id));
    const u = await me(ali); assert.equal(u.board, null); assert.ok(!u.units.some((x) => x.id === board.id)); assert.equal(u.units.length, a.units.filter((x) => x.active).length);
    const up = await admin.init(randomBytes(100), 'yk.jpg', { unit: board.id }); assert.equal(up.s, 400); assert.ok(!up.url);
    const acc = { username: 'kuruluye', name: 'kuruluye', role: 'user', unit: board.id, key: key('kuruluye', 'gecici') };
    assert.equal((await admin.j('/admin/users', { body: acc })).s, 400);
    const aliId = (await admin.ok('/admin/users')).users.find((x) => x.username === 'ali').id;
    assert.equal((await admin.j(`/admin/users/${aliId}`, { body: { name: 'ali', role: 'user', unit: board.id } })).s, 400);
    assert.ok(!(await admin.ok('/admin/report')).units.some((x) => x.id === board.id));
    for (const b of [{ name: 'Kurul', active: true }, { name: board.name, active: false }]) assert.equal((await admin.j(`/admin/units/${board.id}`, { body: b })).s, 403);
    for (const path of ['/admin/units', `/admin/units/${unit[3].id}`]) { const r = await admin.j(path, { body: { name: board.name, active: true } }); assert.equal(r.s, 409); assert.match(r.error, /ayrılmış/); }
    assert.equal((await me(admin)).board.name, board.name);
  });
  await t('ŞYK tutanağı: yalnız yönetici yazar; kararın birimi ŞYK ya da olmayan birim olamaz', async () => {
    assert.equal((await ali.j('/minutes', { body: draft({ unit: board.id }) })).s, 403);
    for (const bad of [board.id, 9999]) assert.equal((await admin.j('/minutes', { body: draft({ unit: board.id, decisions: [{ text: 'x', unit: bad }] }) })).s, 400, String(bad));
    yk = (await admin.ok('/minutes', { body: draft({ unit: board.id, decisions: [
      { text: 'ŞYK eğitim işi', due: '2026-01-20', unit: unit[0].id }, { text: 'ŞYK hac işi', due: '2026-01-20', unit: unit[1].id }, { text: 'ŞYK genel işi', due: '2026-01-20', unit: null }] }) })).id;
    const m = await get(admin, yk); assert.equal(m.unit, board.name); assert.deepEqual(m.decisions.map((d) => d.unit), [unit[0].id, unit[1].id, null]); assert.equal(m.decisions[0].unitName, unit[0].name);
    for (const c of [ali, veli, can]) assert.equal((await c.j(`/minutes/${yk}`)).s, 404);
  });
  await t('ŞYK kararları: karar birimi görünür, işaretler, sayılır, aranır; tutanak metni açılmaz', async () => {
    const before = { a: await admin.ok('/home'), ali: await ali.ok('/home'), veli: await veli.ok('/home') };
    assert.equal((await decide(yk)).s, 200);
    assert.equal((await admin.ok('/home')).overdue, before.a.overdue + 3);
    assert.equal((await ali.ok('/home')).overdue, before.ali.overdue + 1, 'only the decision of the own unit');
    assert.equal((await veli.ok('/home')).overdue, before.veli.overdue + 1);
    const a = await byText(ali), v = await byText(veli);
    assert.deepEqual([a['ŞYK eğitim işi'].unit, a['ŞYK hac işi'].unit, a['ŞYK genel işi'].unit], [unit[0].name, unit[1].name, board.name]);
    assert.deepEqual([!!a['ŞYK eğitim işi'].canMark, !!a['ŞYK hac işi'].canMark, !!a['ŞYK genel işi'].canMark], [true, false, false]);
    assert.deepEqual([!!v['ŞYK eğitim işi'].canMark, !!v['ŞYK hac işi'].canMark, !!v['ŞYK genel işi'].canMark], [false, true, false]);
    for (const list of [a, v]) for (const d of Object.values(list).filter((x) => x.text.startsWith('ŞYK '))) assert.ok(!d.minute && !JSON.stringify(d).includes(yk));
    for (const c of [ali, veli, can]) { assert.equal((await c.j(`/minutes/${yk}`)).s, 404); assert.ok(!(await minuteIds(c)).includes(yk)); }
    const found = async (w) => Object.keys(await byText(veli, '?q=' + encodeURIComponent(w))).filter((x) => x.startsWith('ŞYK '));
    assert.deepEqual(await found(unit[1].name.toLocaleLowerCase('tr')), ['ŞYK hac işi']);
    assert.deepEqual(await found('yönetim kurulu'), ['ŞYK genel işi']);
    ykd = (await get(admin, yk)).decisions.map((d) => d.id);
    for (const [c, i, code] of [[veli, 0, 403], [ali, 1, 403], [ali, 2, 403], [veli, 2, 403], [can, 0, 200], [veli, 1, 200], [admin, 2, 200]]) assert.equal((await c.j(`/decisions/${ykd[i]}`, { body: { done: true } })).s, code, `${i} ${code}`);
    await can.ok(`/decisions/${ykd[0]}`, { body: { done: false } });
    assert.equal((await veli.j(`/minutes/${yk}`)).s, 404);
  });
  await t('birim tutanağında başka birime verilen karar: iki birim de işaretler, gecikme karar birimine yazılır', async () => {
    const before = { ali: await ali.ok('/home'), veli: await veli.ok('/home') };
    const id = (await ali.ok('/minutes', { body: draft({ decisions: [{ text: 'hac birimine iş', due: '2026-01-20', unit: unit[1].id }] }) })).id;
    assert.equal((await decide(id)).s, 200);
    assert.equal((await ali.ok('/home')).overdue, before.ali.overdue); assert.equal((await veli.ok('/home')).overdue, before.veli.overdue + 1);
    const d = (await byText(veli))['hac birimine iş']; assert.equal(d.unit, unit[1].name); assert.ok(d.canMark && !d.minute);
    assert.equal((await veli.j(`/minutes/${id}`)).s, 404);
    for (const c of [veli, can]) await c.ok(`/decisions/${d.id}`, { body: { done: c === veli } });
  });
  await t('karar birimi: eski sayfa göndermezse korunur, null siler; kapalı birim yalnız eskisinde kalır', async () => {
    let m = await get(admin, yk);
    const save = async (decisions, extra = {}) => { const r = await admin.j(`/minutes/${yk}`, { body: { ...draft({ unit: board.id }), ...extra, decisions, rev: m.rev } }); m = await get(admin, yk); return r; };
    assert.equal((await save(m.decisions.map(({ unit: _, unitName, ...d }) => d))).s, 200);
    assert.deepEqual(m.decisions.map((d) => d.unit), [unit[0].id, unit[1].id, null]);
    const spare = (await admin.ok('/admin/units', { body: { name: 'Geçici' } }), (await me(admin)).units.find((u) => u.name === 'Geçici').id);
    assert.equal((await save([...m.decisions.slice(0, 2), { ...m.decisions[2], unit: spare }])).s, 200);
    await admin.ok(`/admin/units/${spare}`, { body: { name: 'Geçici', active: false } });
    assert.equal((await save(m.decisions)).s, 200, 'kept'); assert.equal(m.decisions[2].unit, spare);
    assert.equal((await save([...m.decisions, { text: 'yeni', unit: spare }])).s, 400, 'not for a new one');
    assert.equal((await save([{ ...m.decisions[0], unit: null }, ...m.decisions.slice(1)])).s, 200); assert.equal(m.decisions[0].unit, null);
  });
  await t('görev listesi: yalnız yönetici okur ve yazar; sıra korunur', async () => {
    const rows = [{ title: 'Şube Başkanı', name: 'Uydurma Bir' }, { title: 'Şube Sekreteri', name: 'Uydurma İki' }, { title: '', name: 'Uydurma Üç' }];
    for (const c of [ali, veli, can]) { assert.equal((await c.j('/admin/roster')).s, 403); assert.equal((await c.j('/admin/roster', { body: { rows } })).s, 403); }
    assert.equal((await anon.j('/admin/roster')).s, 401);
    assert.deepEqual((await admin.ok('/admin/roster')).rows, []);
    await admin.ok('/admin/roster', { body: { rows } }); assert.deepEqual((await admin.ok('/admin/roster')).rows, rows);
    for (const bad of [{}, { rows: [{}] }, { rows: [{ title: 'adsız' }] }, { rows: [{ name: 'İsmail, Latif' }] }, { rows: [{ name: 'Ali ve Veli' }] }, { rows: [{ name: 'Aynı Ad' }, { name: 'aynı  ad' }] }, { rows: [{ title: 'x'.repeat(81) }] }, { rows: Array.from({ length: 61 }, (_, i) => ({ name: 'k' + i })) }]) assert.equal((await admin.j('/admin/roster', { body: bad })).s, 400, JSON.stringify(bad).slice(0, 40));
    assert.deepEqual((await admin.ok('/admin/roster')).rows, rows, 'a refused list changes nothing');
  });
  await t('ŞYK yoklaması tutanakta kopya olarak durur; liste değişince eski rapor değişmez, birim görmez', async () => {
    const attendance = [{ title: 'Şube Başkanı', name: 'Uydurma Bir', mark: 'y' }, { title: 'Şube Sekreteri', name: 'Uydurma İki', mark: 'n' }, { title: 'Şube Basın Yayın Başkanı', name: '', mark: 'uydurma' }];
    const id = (await admin.ok('/minutes', { body: draft({ unit: board.id, attendees: '', lesson: 'Sabır', attendance, decisions: [{ text: 'Başlık: metin', owner: 'ŞYK\nUydurma Bir\n Uydurma Bir \n' }] }) })).id;
    let m = await get(admin, id); assert.equal(m.board, true); assert.equal(m.lesson, 'Sabır'); assert.deepEqual(m.attendance, [attendance[0], attendance[1], { ...attendance[2], mark: '' }]); assert.equal(m.decisions[0].owner, 'ŞYK\nUydurma Bir');
    assert.equal((await decide(id)).s, 200);
    await admin.ok('/admin/roster', { body: { rows: [{ title: 'Yeni görev', name: 'Başka' }] } });
    for (const c of [ali, veli, can]) assert.equal((await c.j(`/minutes/${id}`)).s, 404);
    assert.ok(!JSON.stringify(await decisions(veli)).includes('Sabır'));
    m = await get(admin, id);
    const { attendance: _a, lesson: _l, ...older } = draft({ unit: board.id });
    await admin.ok(`/minutes/${id}`, { body: { ...older, decisions: m.decisions, rev: m.rev } });
    m = await get(admin, id); assert.equal(m.attendance.length, 3); assert.equal(m.lesson, 'Sabır');
    assert.equal((await admin.j(`/minutes/${id}`, { body: { ...draft({ unit: board.id }), attendance: [{}], rev: m.rev } })).s, 400);
    for (const bad of [{ text: 'a', owner: Array.from({ length: 11 }, (_, i) => 'k' + i).join('\n') }, { text: 'a', owner: 'x'.repeat(81) }]) assert.equal((await admin.j('/minutes', { body: draft({ unit: board.id, decisions: [bad] }) })).s, 400);
    const own = (await ali.ok('/minutes', { body: draft({ lesson: 'birim', attendance }) })).id;
    const u = await get(ali, own); assert.equal(u.board, false); assert.equal(u.lesson, ''); assert.deepEqual(u.attendance, []);
  });
  await t('rapor logosu: yalnız yönetici yükler; yalnız PNG/JPEG; oturumsuz alamaz', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(100)]);
    const put = (c, body, type = 'image/png') => c.j('/admin/logo', { method: 'POST', raw: true, body, headers: { 'content-type': type } });
    assert.equal((await ali.req('/logo')).status, 204);
    assert.equal((await put(ali, png)).s, 403); assert.equal((await put(anon, png)).s, 401);
    for (const bad of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), Buffer.from('<html>'), Buffer.from('GIF89a....')]) assert.equal((await put(admin, bad)).s, 400);
    assert.equal((await put(admin, Buffer.concat([png, Buffer.alloc(300 * 1024)]))).s, 413);
    assert.equal((await put(admin, png, 'text/html')).s, 200);
    const r = await ali.req('/logo'); assert.equal(r.headers.get('content-type'), 'image/png'); assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); assert.ok(Buffer.from(await r.arrayBuffer()).equals(png));
    assert.equal((await anon.req('/logo')).status, 401);
    assert.equal((await ali.j('/admin/logo', { method: 'DELETE' })).s, 403);
    await put(admin, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), randomBytes(20)])); assert.equal((await ali.req('/logo')).headers.get('content-type'), 'image/jpeg');
    await admin.ok('/admin/logo', { method: 'DELETE' }); assert.equal((await ali.req('/logo')).status, 204);
  });
  await t('0004: aynı adlı birim sıradan birim kalır, eski tutanak ve kararlar korunur', async () => {
    const dir = STATE + '-old'; rmSync(dir, { recursive: true, force: true });
    const d1 = (...a) => wr('d1', 'execute', 'emanet', '--local', '--persist-to', dir, ...a);
    for (const f of ['0001_init', '0002_minutes', '0003_minute_delete']) d1('--file', `migrations/${f}.sql`);
    d1('--command', `INSERT INTO units(name) VALUES('Şube Yönetim Kurulu (ŞYK)');
      INSERT INTO users(id,username,name,role,unit_id,salt,pass,created_at) VALUES(1,'a','a','user',5,'s','p',0);
      INSERT INTO minutes(id,unit_id,user_id,meeting_date,status,rev,created_at,updated_at) VALUES('m',5,1,'2026-01-01','approved','r',0,0);
      INSERT INTO decisions(id,minute_id,pos,text,search) VALUES('d','m',0,'eski karar','eski karar')`);
    d1('--file', 'migrations/0004_board.sql');
    const q = (sqlText) => JSON.parse(d1('--json', '--command', sqlText))[0].results;
    assert.deepEqual(q('SELECT name FROM units WHERE board=1'), [{ name: 'ŞYK Şube Yönetim Kurulu' }]);
    assert.deepEqual(q("SELECT u.name,u.board,d.unit_id FROM decisions d JOIN minutes m ON m.id=d.minute_id JOIN units u ON u.id=m.unit_id"), [{ name: 'Şube Yönetim Kurulu (ŞYK)', board: 0, unit_id: null }]);
    rmSync(dir, { recursive: true, force: true });
    await new Promise((r) => setTimeout(r, 100)); // the blocking commands left fetch holding sockets the server has closed
  });
  await t('0006: var olan her şey ilk kurumun olur; kayıtlar ve bağlantılar korunur', async () => {
    const dir = STATE + '-orgs'; rmSync(dir, { recursive: true, force: true });
    const d1 = (...a) => wr('d1', 'execute', 'emanet', '--local', '--persist-to', dir, ...a);
    for (const f of ['0001_init', '0002_minutes', '0003_minute_delete', '0004_board', '0005_report']) d1('--file', `migrations/${f}.sql`);
    d1('--command', `INSERT INTO users(id,username,name,role,unit_id,salt,pass,created_at) VALUES(1,'a','a','user',1,'s','p',0);
      INSERT INTO files(id,unit_id,user_id,name,mime,size,hash,event_date,status,created_at) VALUES('f',1,1,'n','image/png',1,'h','2026-01-01','approved',0);
      INSERT INTO minutes(id,unit_id,user_id,meeting_date,status,rev,created_at,updated_at) VALUES('m',1,1,'2026-01-01','approved','r',0,0);
      INSERT INTO roster(pos,title,name) VALUES(0,'Başkan','Ad'); INSERT INTO settings(k,v) VALUES('google_email','x@example.org')`);
    d1('--file', 'migrations/0006_orgs.sql');
    d1('--file', 'migrations/0007_invites.sql');
    d1('--file', 'migrations/0008_platform.sql');
    d1('--file', 'migrations/0009_numbers.sql');
    const q = (sqlText) => JSON.parse(d1('--json', '--command', sqlText))[0].results;
    assert.deepEqual(q('SELECT DISTINCT org_id FROM units UNION SELECT org_id FROM users UNION SELECT org_id FROM files UNION SELECT org_id FROM minutes UNION SELECT org_id FROM roster'), [{ org_id: 1 }]);
    assert.deepEqual(q('SELECT COUNT(*) n FROM files f JOIN units u ON u.id=f.unit_id'), [{ n: 1 }]);
    assert.deepEqual(q("SELECT v FROM org_settings WHERE org_id=1 AND k='google_email'"), [{ v: 'x@example.org' }]);
    assert.deepEqual(q('PRAGMA foreign_key_check'), []);
    rmSync(dir, { recursive: true, force: true });
    await new Promise((r) => setTimeout(r, 100));
  });
  await t('0004 uygulanmamışsa dosya tarafı çalışmaya devam eder', async () => {
    sql('DROP INDEX units_board'); sql('ALTER TABLE units RENAME COLUMN board TO board_off');
    try {
      await admin.ok('/me'); await ali.ok('/me'); await admin.ok('/admin/report'); assert.equal((await ali.init(randomBytes(10), 'once4.jpg')).s, 200);
    } finally { sql('ALTER TABLE units RENAME COLUMN board_off TO board'); sql('CREATE UNIQUE INDEX units_board ON units(org_id) WHERE board=1'); }
  });
  await t('toplantı tabloları yoksa dosya tarafı çalışmaya devam eder', async () => {
    sql('ALTER TABLE minutes RENAME TO minutes_off');
    try { assert.equal((await admin.ok('/admin/overview')).minutes, 0); await ali.ok('/files'); } finally { sql('ALTER TABLE minutes_off RENAME TO minutes'); }
  });
  await t('kapatılan hesap hemen düşer; hatalı girişler kilitlenir', async () => {
    const us = (await admin.ok('/admin/users')).users; await admin.ok(`/admin/users/${us.find((u) => u.username === 'veli').id}/active`, { body: { active: false } }); assert.equal((await veli.j('/files')).s, 401); assert.equal((await veli.login('veli', 'yenisifre')).s, 401);
    let last; for (let i = 0; i < 7; i++) last = await anon.login('ali', 'yanlis'); assert.equal(last.s, 429);
  });
  await t('Google anahtarları hiçbir yanıtta tarayıcıya gitmez', async () => {
    assert.ok(seen.length > 50); for (const s of Object.values(SECRETS)) assert.ok(!seen.some((x) => x.includes(s)), s);
  });
  await t('rapor ve kayıt defteri', async () => { const r = await admin.ok('/admin/report'); assert.ok(r.units[0].months.some((m) => m > 0)); assert.ok((await admin.ok('/admin/log')).log.length > 10); });
  console.log(`\n${n} test geçti`);
  if (process.env.KEEP) { console.log('açık'); await new Promise((r) => process.once('SIGTERM', r)); }
} catch (e) { console.error(e); console.error(out.slice(-2500)); process.exitCode = 1; } finally { stop(); if (LOCAL && dev.exitCode === null) await new Promise((r) => dev.once('exit', r)); }
