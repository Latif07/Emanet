// node test/e2e.mjs  |  BIG_MB=300 ile büyük video denemesi
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { g, server, SECRETS } from './fake-google.mjs';
import { Uploader } from '../public/upload.js';
const STATE = '/tmp/emanet-test', B = 'http://127.0.0.1:8799', PART = 5 << 20, BIG = +(process.env.BIG_MB || 40);
rmSync(STATE, { recursive: true, force: true });
const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
const wr = (...a) => execFileSync('npx', ['wrangler', ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const sql = (q) => wr('d1', 'execute', 'emanet', '--local', '--persist-to', STATE, '--command', q);
wr('d1', 'migrations', 'apply', 'emanet', '--local', '--persist-to', STATE);
await new Promise((r) => server.listen(9911, r));
const vars = { APP_SECRET: 'x'.repeat(40), SETUP_KEY: 'kur', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: SECRETS.client, GOOGLE_AUTH_BASE: 'http://127.0.0.1:9911', GOOGLE_TOKEN_BASE: 'http://127.0.0.1:9911', GOOGLE_API_BASE: 'http://127.0.0.1:9911' };
const dev = spawn('npx', ['wrangler', 'dev', '--port', '8799', '--test-scheduled', '--persist-to', STATE, ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { env: { ...env, HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '' }, detached: true });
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
const disconnect = () => sql("DELETE FROM settings WHERE k IN ('google_refresh','google_access')");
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
    const id = await ali.upload(randomBytes(4000), 'z.jpg'); sql("DELETE FROM settings WHERE k='google_access'"); g.revoke = true; const r = await admin.j(`/admin/files/${id}/approve`, { body: {} }); assert.equal(r.code, 'google'); assert.equal((await ali.init(randomBytes(10), 'q.jpg')).code, 'google'); g.revoke = false; assert.equal(await statusOf(admin, id), 'pending'); await approve(admin, id);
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
} catch (e) { console.error(e); console.error(out.slice(-2500)); process.exitCode = 1; } finally { stop(); }
