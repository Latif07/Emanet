// node test/e2e.mjs  |  BIG_MB=300 ile büyük video denemesi
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { g, server } from './fake-google.mjs';
const STATE = '/tmp/emanet-test', B = 'http://127.0.0.1:8799', PART = 5 << 20, BIG = +(process.env.BIG_MB || 40);
rmSync(STATE, { recursive: true, force: true });
const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
const wr = (...a) => execFileSync('npx', ['wrangler', ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const sql = (q) => wr('d1', 'execute', 'emanet', '--local', '--persist-to', STATE, '--command', q);
wr('d1', 'migrations', 'apply', 'emanet', '--local', '--persist-to', STATE);
await new Promise((r) => server.listen(9911, r));
const vars = { APP_SECRET: 'x'.repeat(40), SETUP_KEY: 'kur', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'sec', GOOGLE_AUTH_BASE: 'http://127.0.0.1:9911', GOOGLE_TOKEN_BASE: 'http://127.0.0.1:9911', GOOGLE_API_BASE: 'http://127.0.0.1:9911' };
const dev = spawn('npx', ['wrangler', 'dev', '--port', '8799', '--test-scheduled', '--persist-to', STATE, ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { env: { ...env, HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '' }, detached: true });
let out = ''; dev.stdout.on('data', (d) => { out += d; }); dev.stderr.on('data', (d) => { out += d; });
const stop = () => { try { process.kill(-dev.pid); } catch {} server.close(); server.closeAllConnections(); };
for (let i = 0; i < 80; i++) { try { await fetch(B + '/api/setup'); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }

const key = (u, p) => pbkdf2Sync(p, 'emanet:' + u, 210000, 32, 'sha256').toString('hex');
class Client {
  async req(path, { method, body, raw, headers } = {}) {
    const r = await fetch(B + '/api' + path, { method: method || (body ? 'POST' : 'GET'), redirect: 'manual', headers: { 'x-emanet': '1', cookie: this.c || '', ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers }, body: raw ? body : body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) this.c = sc.split(';')[0]; return r;
  }
  async j(path, o) { const r = await this.req(path, o); return { s: r.status, ...(await r.json()) }; }
  async ok(path, o) { const r = await this.j(path, o); assert.equal(r.s, 200, `${path}: ${JSON.stringify(r)}`); return r; }
  login(u, p) { return this.j('/login', { body: { username: u, key: key(u, p) } }); }
  async init(buf, name, extra = {}) { return this.j('/files', { body: { name, size: buf.length, mime: 'image/jpeg', hash: createHash('sha256').update(buf).digest('hex'), ...extra } }); }
  part(id, buf, at) { return this.ok(`/files/${id}/parts/${at}`, { method: 'PUT', raw: true, body: buf.subarray(at, at + PART) }); }
  async upload(buf, name, extra) {
    const u = await this.init(buf, name, extra); assert.equal(u.s, 200, JSON.stringify(u));
    for (let at = u.offset, i = 0; at < buf.length; i++) { assert.ok(i < 100, 'ilerlemiyor'); at = (await this.part(u.id, buf, at)).offset; }
    await this.ok(`/files/${u.id}/complete`, { body: {} }); return u.id;
  }
}
const approve = async (c, id) => { const r = await c.j(`/admin/files/${id}/approve`, { body: {} }); assert.equal(r.done, true, JSON.stringify(r)); };
const where = (f) => { const names = []; for (let p = f.parents?.[0]; p; p = g.files.get(p).parents?.[0]) names.unshift(g.files.get(p).name); return names.join('/'); };
let n = 0; const t = async (name, fn) => { const a = Date.now(); await fn(); n++; console.log(`✓ ${name} (${Date.now() - a} ms)`); };
const admin = new Client(), ali = new Client(), veli = new Client(), anon = new Client();
const drv = (name) => [...g.files.values()].filter((f) => f.name === name);
let unit, a1;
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
  await t('Drive bağlı değilken yükleme açık hata verir', async () => {
    const r = await ali.init(randomBytes(100), 'erken.jpg'); assert.equal(r.s, 409); assert.equal(r.code, 'google');
  });
  await t('Google bağlama; sahte state reddedilir', async () => {
    const { url } = await admin.ok('/admin/google/start', { body: {} }); const u = new URL(url);
    assert.equal(u.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file');
    assert.ok(!(await admin.req('/google/callback?code=c&state=sahte')).headers.get('location').endsWith('=ok'));
    assert.ok((await admin.req('/google/callback?code=c&state=' + u.searchParams.get('state'))).headers.get('location').endsWith('google=ok'));
    assert.equal((await admin.ok('/admin/overview')).google, 'cami@example.org');
  });
  await t('yükleme Onay Bekleyen klasörüne gider; onay birim klasörüne taşır', async () => {
    a1 = await ali.upload(randomBytes(12000), 'a1.jpg', { note: 'Açılış' }); assert.equal(where(drv('a1.jpg')[0]), 'Emanet/Onay Bekleyen');
    assert.equal((await ali.req(`/files/${a1}/content`)).status, 200);
    await approve(admin, a1); assert.equal(drv('a1.jpg').length, 1); assert.equal(where(drv('a1.jpg')[0]), `Emanet/${new Date().getFullYear()}/${unit[0].name}`);
    assert.match(drv('a1.jpg')[0].description, /Yükleyen: ali[\s\S]*Onaylayan: Latif/);
    await approve(admin, a1); // ikinci onay zararsız
  });
  await t('küçük önizleme veritabanında saklanır', async () => {
    const b = randomBytes(6000), th = randomBytes(1500), u = await ali.init(b, 'onizleme.jpg'); await ali.part(u.id, b, 0);
    await ali.ok(`/files/${u.id}/thumb`, { method: 'PUT', raw: true, body: th }); await ali.ok(`/files/${u.id}/complete`, { body: {} });
    assert.ok(Buffer.from(await (await ali.req(`/files/${u.id}/thumb`)).arrayBuffer()).equals(th));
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
  await t('yarım kalan yükleme kaldığı bayttan sürer; eksikken bitmez', async () => {
    const b = randomBytes(PART * 2 + 777), u = await ali.init(b, 'yarim.mp4'); assert.equal((await ali.part(u.id, b, 0)).offset, PART);
    assert.equal((await ali.j(`/files/${u.id}/complete`, { body: {} })).s, 409);
    assert.equal((await ali.j(`/files/${u.id}/parts/${PART}`, { method: 'PUT', raw: true, body: b.subarray(0, 100) })).s, 400);
    assert.equal((await ali.part(u.id, b, 0)).offset, PART); // yanlış yerden gelen parça yazılmaz
    const v = await ali.init(b, 'yarim.mp4'); assert.equal(v.id, u.id); assert.equal(v.offset, PART);
    const id = await ali.upload(b, 'yarim.mp4'); const back = Buffer.from(await (await ali.req(`/files/${id}/content`)).arrayBuffer()); assert.ok(back.equals(b));
    const part = await ali.req(`/files/${id}/content`, { headers: { range: 'bytes=5242870-5242899' } }); assert.equal(part.status, 206); assert.ok(Buffer.from(await part.arrayBuffer()).equals(b.subarray(5242870, 5242900)));
  });
  await t(`${BIG} MB video: Drive'a parçalı aktarım, kopma ve oturum kaybı`, async () => {
    const b = randomBytes(BIG << 20), u = await ali.init(b, 'buyuk.mp4', { mime: 'video/mp4' }); await ali.part(u.id, b, 0);
    g.loseNext = true; assert.equal((await ali.part(u.id, b, PART)).offset, 0); // oturum öldü: baştan
    g.dropNext = 1; const id = await ali.upload(b, 'buyuk.mp4', { mime: 'video/mp4' }); assert.equal(id, u.id);
    await approve(admin, id); const f = drv('buyuk.mp4'); assert.equal(f.length, 1); assert.equal(f[0].sha, createHash('sha256').update(b).digest('hex'));
    console.log(`  en büyük parça ${g.maxChunk >> 20} MB, özet birebir aynı`);
  });
  await t('silme Drive çöpüne taşır, geri alma çalışır, günlük özet akşam çıkar', async () => {
    await ali.ok(`/files/${a1}`, { method: 'DELETE' }); assert.ok(drv('a1.jpg')[0].trashed);
    sql("UPDATE log SET at=at-86400000 WHERE action='sildi'"); const s = (await admin.ok('/admin/overview')).summary; assert.ok(s.items.some((i) => i.user === 'ali' && i.detail === 'a1.jpg'));
    await admin.ok('/admin/summary/ack', { body: { until: s.until } }); assert.equal((await admin.ok('/admin/overview')).summary.items.length, 0);
    await admin.ok(`/admin/files/${a1}/restore`, { body: {} }); assert.ok(!drv('a1.jpg')[0].trashed);
  });
  await t('silinen bekleyen dosya geri alınınca yine onay bekler', async () => {
    const id = await ali.upload(randomBytes(3000), 'geri.jpg'); await ali.ok(`/files/${id}`, { method: 'DELETE' }); assert.ok(drv('geri.jpg')[0].trashed);
    await admin.ok(`/admin/files/${id}/restore`, { body: {} }); assert.equal((await ali.ok('/files')).files.find((f) => f.id === id).status, 'pending'); await approve(admin, id);
  });
  await t('geri çevirme sebebi görünür; dosya Drive\'dan silinir', async () => {
    const id = await ali.upload(randomBytes(5000), 'bulanik.jpg'); await admin.ok(`/admin/files/${id}/reject`, { body: { reason: 'Bulanık' } });
    assert.equal((await ali.ok('/files')).files.find((f) => f.id === id).reason, 'Bulanık'); assert.equal((await ali.req(`/files/${id}/content`)).status, 404); assert.equal(drv('bulanik.jpg').length, 0);
  });
  await t('30 günü dolan bekleyen Drive\'dan silinir, yenisi kalır', async () => {
    const o = await ali.upload(randomBytes(5000), 'eski.jpg'), y = await ali.upload(randomBytes(5000), 'yeni.jpg'); sql(`UPDATE files SET created_at=created_at-31*86400000 WHERE id='${o}'`);
    await fetch(B + '/cdn-cgi/handler/scheduled'); assert.equal((await ali.req(`/files/${o}/content`)).status, 404); assert.equal(drv('eski.jpg').length, 0); assert.equal((await ali.req(`/files/${y}/content`)).status, 200);
  });
  await t('zararlı HTML/SVG tarayıcıda açılmaz, indirilir', async () => {
    for (const mime of ['text/html', 'image/svg+xml']) { const id = await ali.upload(randomBytes(300), 'x.html', { mime }); const r = await ali.req(`/files/${id}/content`); assert.equal(r.headers.get('content-type'), 'application/octet-stream'); assert.match(r.headers.get('content-disposition'), /^attachment/); await r.arrayBuffer(); }
  });
  await t('iptal edilen Google izni anlaşılır hata verir', async () => {
    const id = await ali.upload(randomBytes(4000), 'z.jpg'); sql("DELETE FROM settings WHERE k='google_access'"); g.revoke = true; const r = await admin.j(`/admin/files/${id}/approve`, { body: {} }); assert.equal(r.code, 'google'); g.revoke = false;
    assert.equal((await ali.ok('/files')).files.find((f) => f.id === id).status, 'pending'); await approve(admin, id);
  });
  await t('kapatılan hesap hemen düşer; hatalı girişler kilitlenir', async () => {
    const us = (await admin.ok('/admin/users')).users; await admin.ok(`/admin/users/${us.find((u) => u.username === 'veli').id}/active`, { body: { active: false } }); assert.equal((await veli.j('/files')).s, 401); assert.equal((await veli.login('veli', 'yenisifre')).s, 401);
    let last; for (let i = 0; i < 7; i++) last = await anon.login('ali', 'yanlis'); assert.equal(last.s, 429);
  });
  await t('rapor ve kayıt defteri', async () => { const r = await admin.ok('/admin/report'); assert.ok(r.units[0].months.some((m) => m > 0)); assert.ok((await admin.ok('/admin/log')).log.length > 10); });
  console.log(`\n${n} test geçti`);
  if (process.env.KEEP) { console.log('açık'); await new Promise((r) => process.once('SIGTERM', r)); }
} catch (e) { console.error(e); console.error(out.slice(-2500)); process.exitCode = 1; } finally { stop(); }
