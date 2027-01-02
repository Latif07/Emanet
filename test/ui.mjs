// The browser side, driven in Chromium against the Worker (in-process) and the fake Google. Phone sized screen.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { assets, d1, openDb, serve, vars } from './local.mjs';
import { g, server as google, SECRETS } from './fake-google.mjs';

const PORT = 8798, B = `http://127.0.0.1:${PORT}`, G = 'http://127.0.0.1:9911';
await new Promise((r) => google.listen(9911, '127.0.0.1', r));
const db = openDb();
const sql = (q, ...a) => db.prepare(q).run(...a);
const env = { ...vars(), APP_SECRET: 'x'.repeat(40), SETUP_KEY: 'kur', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: SECRETS.client, GOOGLE_AUTH_BASE: G, GOOGLE_TOKEN_BASE: G, GOOGLE_API_BASE: G, DB: d1(db), ASSETS: assets(G) };
const app = await serve(env, PORT);

const PNG = readFileSync(new URL('../public/icon-192.png', import.meta.url));
const image = (name, tail = name) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from(tail)]) });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'tr-TR', timezoneId: 'Europe/London', baseURL: B });
await context.grantPermissions(['clipboard-read', 'clipboard-write']);
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
// Chromium forgets the counts of a document that is left, so they are collected before every navigation.
const coverage = [], measure = () => page.coverage.startJSCoverage({ resetOnNavigation: false });
const flush = async () => { coverage.push(...await page.coverage.stopJSCoverage()); await measure(); };
await measure();
for (const move of ['goto', 'reload']) { const real = page[move].bind(page); page[move] = async (...a) => { await flush(); return real(...a); }; }
await context.route(`${G}/o/oauth2/**`, (r) => {
  const state = new URL(r.request().url()).searchParams.get('state');
  return r.fulfill({ status: 302, headers: { location: `${B}/api/google/callback?code=c&state=${state}` } });
});

/* ---------- helpers ---------- */
const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const dialog = () => page.locator('dialog[open]').last();
const inDialog = (name) => btn(name, dialog());
const toast = (text) => page.locator('#toast.on', { hasText: text }).waitFor();
const seen = (text) => page.getByText(text).first().waitFor();
const head = (text) => page.locator('main h1, .login h1', { hasText: text }).first().waitFor();
const home = async () => { if (await page.locator('.bar .pill', { hasText: 'Ana sayfa' }).count()) await page.locator('.bar .pill', { hasText: 'Ana sayfa' }).click(); await head('Merhaba'); };
const tile = (title) => page.locator('.tile', { hasText: title }).click();
const line = (title) => page.locator('.line', { has: page.locator('b', { hasText: title }) }).first().click();
const field = (label, value, scope = page) => scope.getByLabel(label, { exact: true }).fill(value);
const keys = {};
/** Signs in from a fresh page. */
async function as(user) {
  await context.clearCookies(); await page.goto('/'); await head('Emanet');
  await field('Kullanıcı adı', user); await field('Şifre', keys[user]); await btn('Giriş yap').click(); await head('Merhaba');
}
const manage = async (screen) => { await home(); await line('Rapor ve yönetim'); await line(screen); };
const once = async (pattern, fn, method) => {
  let used = false;
  await page.route(pattern, (route) => {
    if (used || (method && route.request().method() !== method)) return route.fallback();
    used = true; return fn(route);
  });
};
const reply = (status, body) => (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const count = (where) => db.prepare(`SELECT COUNT(*) n FROM ${where}`).get().n;

let n = 0;
const t = async (name, fn) => { await fn(); await page.unrouteAll({ behavior: 'wait' }); n++; console.log(`✓ ${name}`); };
try {
  await t('bağlantı yokken tekrar deneme ekranı, sonra ilk kurulum', async () => {
    await once('**/api/me', reply(500, { error: 'Sunucu meşgul' }));
    await page.goto('/'); await head('Bağlanılamadı'); await btn('Tekrar dene').click(); await head('İlk kurulum'); await seen('uygulama içinden sıfırlanamaz');
    await field('Kurulum anahtarı', 'yanlis'); await field('Adınız soyadınız', 'Yönetici Deneme'); await field('Kullanıcı adı', 'yonetici'); await field('Şifre (en az 8 karakter)', 'sifre-12345');
    await btn('Yönetici hesabını oluştur').click(); await toast('Kurulum anahtarı yanlış');
    await field('Kurulum anahtarı', 'kur'); await btn('Yönetici hesabını oluştur').click(); await head('Merhaba');
    keys.yonetici = 'sifre-12345';
  });

  await t('Google bağlı değil uyarısı; bağlama ve hata sonucu', async () => {
    await seen('Google Drive bağlı değil');
    await line('Google Drive bağlı değil'); await head('Google Drive');
    await once('**/api/admin/google/start', reply(409, { error: 'Anahtar yok' }));
    await btn("Google Drive'ı bağla").click(); await toast('Anahtar yok');
    await btn("Google Drive'ı bağla").click(); await toast('Google Drive bağlandı.'); await seen('cami@example.org');
    await page.goto('/?google=' + encodeURIComponent('İzin verilmedi')); await toast('İzin verilmedi'); await head('Google Drive');
  });

  const tempPassword = async () => (await dialog().locator('pre.secret').textContent()).match(/Geçici şifre: (\S+)/)[1];
  await t('kullanıcılar: ekleme, giriş bilgisi, düzenleme, sıfırlama, kapatma', async () => {
    await manage('Kullanıcılar'); await head('Kullanıcılar');
    for (const [name, user, unit] of [['Ali Deneme', 'ali', 0], ['Veli Deneme', 'veli', 1]]) {
      await btn('Kullanıcı ekle').click();
      await field('Ad soyad', name, dialog()); await field('Kullanıcı adı', user, dialog()); await field('Görevi (isteğe bağlı)', 'Eğitim', dialog());
      await dialog().locator('select[name=unit]').selectOption({ index: unit });
      await inDialog('Hesabı oluştur').click(); await seen(`${name} için giriş bilgisi`);
      keys[user] = await tempPassword();
      await inDialog('Kopyala').click(); await toast('Kopyalandı.');
      assert.match(await page.evaluate(() => navigator.clipboard.readText()), new RegExp(`Kullanıcı adı: ${user}`));
      if (user === 'veli') { await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error()); }); await inDialog('Kopyala').click(); await toast('Kopyalanamadı'); }
      await inDialog('Kapat').click();
    }
    await btn('Kullanıcı ekle').click(); await field('Ad soyad', 'Kopya', dialog()); await field('Kullanıcı adı', 'ali', dialog());
    await dialog().locator('select[name=role]').selectOption('admin'); assert.ok(await dialog().locator('select[name=unit]').isHidden());
    await inDialog('Hesabı oluştur').click(); await toast('Bu kullanıcı adı alınmış'); await inDialog('Vazgeç').click();
    await page.locator('.item', { hasText: 'Veli Deneme' }).click(); await field('Görevi (isteğe bağlı)', 'Hac sorumlusu', dialog()); await inDialog('Kaydet').click(); await toast('Kaydedildi.'); await seen('Hac sorumlusu');
    await page.locator('.item', { hasText: 'Veli Deneme' }).click(); await inDialog('Şifreyi sıfırla').click(); await inDialog('Vazgeç').click();
    await once('**/password', reply(500, { error: 'Olmadı' }));
    await inDialog('Şifreyi sıfırla').click(); await inDialog('Yeni şifre oluştur').click(); await toast('Olmadı');
    await inDialog('Şifreyi sıfırla').click(); await inDialog('Yeni şifre oluştur').click(); await seen('Veli Deneme için giriş bilgisi'); keys.veli = await tempPassword(); await inDialog('Kapat').click();
    await page.locator('.item', { hasText: 'Veli Deneme' }).click(); await inDialog('Hesabı kapat').click(); await inDialog('Vazgeç').click();
    await once('**/active', reply(500, { error: 'Kapanmadı' }));
    await inDialog('Hesabı kapat').click(); await inDialog('Hesabı kapat').click(); await toast('Kapanmadı');
    await inDialog('Hesabı kapat').click(); await inDialog('Hesabı kapat').click();
    await page.locator('.item', { hasText: 'Veli Deneme' }).locator('.tag', { hasText: 'Kapalı' }).waitFor();
    await page.locator('.item', { hasText: 'Veli Deneme' }).click(); await inDialog('Hesabı aç').click();
    await page.locator('.item', { hasText: 'Veli Deneme' }).locator('.tag').waitFor({ state: 'detached' });
  });

  await t('birimler: ekle, adlandır, kapat, aç; açık hesabı olan kapanmaz', async () => {
    await manage('Birimler'); await head('Birimler');
    await btn('Birim ekle').click(); await field('Birim adı', 'Deneme Birimi', dialog()); await inDialog('Kaydet').click(); await seen('Deneme Birimi');
    await page.locator('.item', { hasText: 'Deneme Birimi' }).click(); await field('Birim adı', 'Kütüphane', dialog()); await inDialog('Kaydet').click(); await seen('Kütüphane');
    await page.locator('.item', { hasText: 'Kütüphane' }).click(); await inDialog('Birimi kapat').click(); await page.locator('.item', { hasText: 'Kütüphane' }).locator('.tag').waitFor();
    await page.locator('.item', { hasText: 'Kütüphane' }).click(); await inDialog('Birimi aç').click(); await page.locator('.item', { hasText: 'Kütüphane' }).locator('.tag').waitFor({ state: 'detached' });
    await page.locator('main .item').first().click(); await inDialog('Birimi kapat').click(); await toast('açık hesap var'); await inDialog('Vazgeç').click();
  });

  await t('kişiler: ekle, sırayı değiştir, çıkar; iki ad veya aynı ad reddedilir', async () => {
    await manage('Kişiler'); await head('Kişiler'); await seen('Henüz kişi yok.');
    const add = async (name, title = '') => { await btn('Kişi ekle').click(); await field('Ad soyad (tek kişi)', name, dialog()); await field('Görev (isteğe bağlı)', title, dialog()); await inDialog('Kaydet').click(); };
    await add('Uydurma Bir', 'Şube Başkanı'); await seen('Uydurma Bir');
    await add('Uydurma İki', 'Şube Eğitim Başkanı'); await seen('Uydurma İki');
    await add('İsmail, Latif'); await toast('tek kişi'); await inDialog('Vazgeç').click();
    await add('uydurma bir'); await toast('zaten var'); await inDialog('Vazgeç').click();
    const first = page.locator('main .item').first();
    await first.click(); await inDialog('Aşağı taşı').click(); await page.locator('main .item').nth(1).filter({ hasText: 'Uydurma Bir' }).waitFor();
    await page.locator('main .item').nth(1).click(); await inDialog('Yukarı taşı').click(); await page.locator('main .item').first().filter({ hasText: 'Uydurma Bir' }).waitFor();
    await add('Uydurma Üç'); await seen('Uydurma Üç');
    await page.locator('main .item').last().click(); await inDialog('Listeden çıkar').click(); await inDialog('Vazgeç').click(); await inDialog('Vazgeç').click();
    await page.locator('main .item').last().click(); await inDialog('Listeden çıkar').click(); await inDialog('Listeden çıkar').click(); await page.getByText('Uydurma Üç').waitFor({ state: 'detached' });
    await once('**/api/admin/roster', reply(500, { error: 'Kaydedilemedi' }), 'POST');
    await add('Uydurma Dört'); await toast('Kaydedilemedi'); await inDialog('Kaydet').click(); await seen('Uydurma Dört');
  });

  await t('rapor logosu: büyük dosya reddedilir; yükle ve kaldır', async () => {
    await manage('Rapor logosu'); await seen('Henüz logo yok');
    const input = page.locator('input[type=file]');
    await input.setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: Buffer.alloc(310 * 1024) }); await toast('en fazla 300 KB');
    await input.setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('<svg/>') }); await toast('PNG veya JPEG');
    await input.setInputFiles({ name: 'l.png', mimeType: 'image/png', buffer: PNG }); await toast('Logo kaydedildi.'); await page.locator('img.logo-now').waitFor();
    await btn('Logoyu kaldır').click(); await inDialog('Vazgeç').click();
    await once('**/api/admin/logo', reply(500, { error: 'Kaldırılamadı' }), 'DELETE');
    await btn('Logoyu kaldır').click(); await inDialog('Kaldır').click(); await toast('Kaldırılamadı');
    await btn('Logoyu kaldır').click(); await inDialog('Kaldır').click(); await seen('Henüz logo yok');
    await input.setInputFiles({ name: 'l.png', mimeType: 'image/png', buffer: PNG }); await page.locator('img.logo-now').waitFor();
  });

  await t('çıkış; ilk girişte şifre değiştirmek zorunlu', async () => {
    await home(); await btn('Hesap').click(); await inDialog('Kapat').click();
    await btn('Hesap').click(); await flush(); await inDialog('Çıkış yap').click(); await head('Emanet');
    await field('Kullanıcı adı', 'ali'); await field('Şifre', 'yanlis-sifre'); await btn('Giriş yap').click(); await toast('Kullanıcı adı veya şifre yanlış');
    await field('Şifre', keys.ali); await btn('Giriş yap').click(); await head('Yeni şifre belirleyin');
    await field('Şu anki şifre', keys.ali); await field('Yeni şifre (en az 8 karakter)', 'ali-sifre-1'); await field('Yeni şifre, tekrar', 'ali-sifre-2');
    await btn('Şifreyi değiştir').click(); await toast('Yeni şifreler aynı değil');
    await field('Yeni şifre, tekrar', 'ali-sifre-1'); await btn('Şifreyi değiştir').click(); await head('Merhaba'); keys.ali = 'ali-sifre-1';
    await seen('birimi');
    await btn('Hesap').click(); await field('Şu anki şifre', keys.ali, dialog()); await field('Yeni şifre (en az 8 karakter)', 'ali-sifre-3', dialog()); await field('Yeni şifre, tekrar', 'ali-sifre-3', dialog());
    await inDialog('Şifreyi değiştir').click(); await toast('Şifreniz değişti.'); await page.locator('dialog').waitFor({ state: 'detached' }); keys.ali = 'ali-sifre-3';
  });

  const phone = () => page.locator('input[type=file][aria-label="Telefondan seç"]');
  const finished = () => page.locator('h2', { hasText: 'Yükleme bitti' }).waitFor({ timeout: 20000 });
  const managerNote = async () => { const u = new URL(await page.getByRole('link', { name: "Yöneticiye WhatsApp'la bildir" }).getAttribute('href')); assert.equal(u.host, 'wa.me'); return u.searchParams.get('text'); };
  const clearQueue = () => btn('Listeyi temizle').click();
  await t('yükleme: fotoğraf, açıklama ve önizleme Drive\'a gider', async () => {
    await home(); await tile('Dosya yükle'); await head('Dosya yükle');
    await page.getByText('Açıklama veya tarih ekle').click(); await field('Açıklama', 'Yıl sonu programı');
    await phone().setInputFiles(image('program.png')); await finished();
    const row = db.prepare("SELECT * FROM files WHERE name='program.png'").get();
    assert.deepEqual([row.status, row.note, row.has_thumb], ['pending', 'Yıl sonu programı', 1]);
    const note = await managerNote(); assert.match(note, /^Onay bekliyor/); assert.match(note, /1 yeni dosya/); assert.ok(note.includes(new URL(page.url()).origin)); assert.ok(!/program|Yıl sonu/.test(note), 'no file details leave the app');
    await clearQueue(); assert.ok(await page.locator('h2', { hasText: 'Yükleme bitti' }).isHidden());
  });

  await t('yükleme: aynı dosya için üç seçenek; kalanlara da uygula', async () => {
    await page.getByLabel('Açıklama').fill('');
    await phone().setInputFiles(image('kopya.png', 'program.png')); await inDialog('Vazgeç, yükleme').click(); await finished(); await seen('vazgeçildi'); await clearQueue();
    await phone().setInputFiles(image('iki.png', 'program.png')); await inDialog('İkisi de kalsın').click(); await finished(); await clearQueue();
    await phone().setInputFiles(image('yerine.png', 'program.png')); await inDialog('Eskisinin yerine koy').click(); await finished(); await clearQueue();
    assert.equal(count("files WHERE name='yerine.png' AND replaces_id IS NOT NULL"), 1);
    await phone().setInputFiles([image('t1.png', 'program.png'), image('t2.png', 'program.png'), image('t3.png', 'program.png')]);
    await dialog().getByLabel('Kalan dosyalara da uygula').check(); await inDialog('İkisi de kalsın').click(); await finished(); await clearQueue();
    assert.equal(count("files WHERE name IN ('t1.png','t2.png','t3.png') AND status='pending'"), 3);
    // closing the question without answering uploads nothing
    await phone().setInputFiles(image('esc.png', 'program.png')); await dialog().waitFor(); await page.keyboard.press('Escape'); await finished(); await clearQueue();
    assert.equal(count("files WHERE name='esc.png'"), 0);
  });

  await t('yükleme: boş dosya hata verir ve tekrar denenebilir; ana sayfada uyarı', async () => {
    await phone().setInputFiles({ name: 'bos.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) });
    await seen('Dosya boş görünüyor.'); await btn('Tekrar dene').click(); await seen('Dosya boş görünüyor.');
    await home(); await line('1 dosya gönderilemedi'); await head('Dosya yükle'); await seen('Dosya boş görünüyor.');
    await page.reload(); await head('Dosya yükle');
  });

  await t('yükleme: internet ve Drive bağlantısı koparsa kaldığı yerden sürer', async () => {
    let hold;
    const gate = new Promise((r) => { hold = r; });
    await once('**/api/files', (r) => r.abort(), 'POST');
    let puts = 0;
    await page.route(`${G}/sess/**`, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      if (++puts === 1) return route.abort();
      await gate; return route.fallback();
    });
    await phone().setInputFiles(image('kopuk.png'));
    await seen('internet bekleniyor');
    await home(); await line('1 dosya yükleniyor'); await head('Dosya yükle');
    hold(); await finished(); await clearQueue();
    assert.equal(count("files WHERE name='kopuk.png' AND status='pending'"), 1);
  });

  await t('yükleme: sunucu hatası ve ilerlemeyen Drive dosyayı hatalı bırakır', async () => {
    await once('**/api/files', reply(413, { error: 'Dosya çok büyük' }), 'POST');
    await phone().setInputFiles(image('buyuk.png')); await seen('Dosya çok büyük'); await btn('Tekrar dene').click(); await finished(); await clearQueue();
    await page.route(`${G}/sess/**`, (r) => r.request().method() === 'PUT' ? r.abort() : r.fallback());
    await page.clock.install();
    await phone().setInputFiles(image('takilan.png'));
    const failed = page.getByText("Dosya Google Drive'a gönderilemiyor");
    for (let i = 0; i < 80 && !await failed.count(); i++) { await page.clock.runFor(16000); await page.waitForTimeout(60); }
    await failed.waitFor();
    await page.reload(); await head('Dosya yükle');
  });

  await t('telefonun Paylaş menüsünden gelen dosyalar sorulur, gönderilir, vazgeçilir, bir günde silinir', async () => {
    // What Android does when Emanet is picked in the Share menu: a form with the files is posted to /paylas.
    const share = async (...files) => {
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => navigator.serviceWorker.controller || new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }))));
      await flush();
      await Promise.all([page.waitForURL((u) => !u.search), page.evaluate((list) => {
        const box = new DataTransfer(); for (const [name, type, body] of list) box.items.add(new File([body], name, { type }));
        const input = Object.assign(document.createElement('input'), { type: 'file', name: 'files', multiple: true }); input.files = box.files;
        const form = Object.assign(document.createElement('form'), { method: 'POST', action: '/paylas', enctype: 'multipart/form-data' }); form.append(input); document.body.append(form); form.submit();
      }, files)]);
    };
    const waiting = () => page.evaluate(() => sharedStore.list().then((l) => l.length));
    const sentOnce = (name) => count(`files WHERE name='${name}' AND status='pending'`);
    await home(); await share(['gezi günü.txt', 'text/plain', 'paylaşılan bir'], ['liste.txt', 'text/plain', 'paylaşılan iki']);
    await head('Dosya yükle'); await seen('2 dosya paylaştınız'); await seen('gezi günü.txt');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    assert.equal(sentOnce('gezi günü.txt'), 0, 'nothing is sent before the person says so');
    await page.getByText('Açıklama veya tarih ekle').click(); await field('Açıklama', 'Paylaşımdan');
    await btn('Gönder').click(); await finished();
    assert.deepEqual([sentOnce('gezi günü.txt'), sentOnce('liste.txt'), await waiting()], [1, 1, 0]);
    assert.equal(db.prepare("SELECT note FROM files WHERE name='liste.txt'").get().note, 'Paylaşımdan'); await clearQueue();

    await share(['yanlis.txt', 'text/plain', 'istemeden']); await seen('1 dosya paylaştınız'); await btn('Vazgeç').click(); await toast('gönderilmedi');
    await phone().waitFor({ state: 'attached' }); assert.deepEqual([sentOnce('yanlis.txt'), await waiting()], [0, 0]);

    await share(['bos.txt', 'text/plain', '']); await toast('boş görünüyor');
    await page.goto('/?paylas=hata'); await toast('alınamadı');

    await share(['eski.txt', 'text/plain', 'dünden']); await seen('1 dosya paylaştınız');
    await page.evaluate(async () => { const now = Date.now(); Date.now = () => now + 25 * 3600e3; window.left = (await sharedStore.list()).length; });
    assert.equal(await page.evaluate(() => window.left), 0, 'a day later it is gone');

    await share(['cikis.txt', 'text/plain', 'çıkışta']); await seen('1 dosya paylaştınız'); await home();
    await btn('Hesap').click(); await flush(); await inDialog('Çıkış yap').click(); await head('Emanet');
    assert.equal(await waiting(), 0, 'signing out leaves no file behind'); await as('ali');
    assert.equal((await fetch(`${B}/paylas`, { method: 'POST', redirect: 'manual' })).headers.get('location'), `${B}/?paylas=hata`);
    await tile('Dosya yükle'); await head('Dosya yükle');
  });

  await t('dosyalar: liste, arama, süzgeç, önizleme, silme', async () => {
    await page.locator('input[type=file][aria-label="Fotoğraf çek"]').setInputFiles(image('kamera.png')); await finished();
    await phone().setInputFiles([{ name: 'gezi.mp4', mimeType: 'video/mp4', buffer: Buffer.from('video-deneme') }, { name: 'rapor.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-deneme') }, { name: 'ses.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ses') }, { name: 'liste', mimeType: '', buffer: Buffer.from('abc') }]);
    await finished(); await clearQueue();
    await home(); await tile('Arşiv'); await head('Arşiv'); await line('Dosyalar'); await seen('gezi.mp4');
    for (const k of ['Video', 'PDF', 'Ses', 'DOSYA']) await page.locator('.th', { hasText: k }).first().waitFor();
    await page.getByLabel('Ara').fill('olmayan-dosya'); await seen('Bu aramaya uyan dosya yok.');
    await page.getByLabel('Ara').fill('gezi'); await page.locator('.item', { hasText: 'gezi.mp4' }).click(); await dialog().locator('video.preview').waitFor(); await inDialog('Kapat').click();
    await page.getByLabel('Ara').fill('program'); await page.locator('.item', { hasText: 'Yıl sonu programı' }).click(); await dialog().locator('img.preview').waitFor(); await seen('Onaylanmazsa silinir');
    await inDialog('Sil').click(); await inDialog('Vazgeç').click();
    await once('**/api/files/*', reply(409, { error: 'Durum değişmiş' }), 'DELETE');
    await inDialog('Sil').click(); await inDialog('Çöpe taşı').click(); await toast('Durum değişmiş');
    await inDialog('Sil').click(); await inDialog('Çöpe taşı').click(); await toast('Dosya çöp kutusuna taşındı.');
    await page.getByLabel('Ara').fill(''); await page.getByLabel('Yıl').selectOption({ index: 1 }); await seen('gezi.mp4');
    await once('**/api/files?*', reply(500, { error: 'Liste alınamadı' }));
    await page.getByLabel('Yıl').selectOption({ index: 0 }); await toast('Liste alınamadı');
    await page.locator('.bar .pill', { hasText: 'Arşiv' }).click(); await head('Arşiv');
  });

  await t('onay: özet, geri çevirme, tek tek ve toplu onay, hatalar', async () => {
    sql("UPDATE log SET at=at-86400000 WHERE action='sildi'");
    sql("UPDATE files SET created_at=created_at-25*86400000 WHERE name='kamera.png'");
    await as('yonetici'); await seen('iş onayınızı bekliyor'); await line('Günlük özet'); await head('iş onayınızı bekliyor');
    await seen('1 dosyanın süresi 7 gün içinde doluyor.');
    await btn('Çöp kutusunu aç').click(); await head('Çöp kutusu'); await page.goBack(); await head('iş onayınızı bekliyor');
    await btn('Gördüm').click(); await page.getByText('Günlük özet').waitFor({ state: 'detached' });
    const card = (name) => page.locator('.card', { hasText: name });
    await card('gezi.mp4').getByRole('button', { name: 'Geri çevir' }).click(); await dialog().getByRole('link', { name: 'Dosyayı indir' }).waitFor(); await inDialog('Vazgeç').click();
    await card('gezi.mp4').getByRole('button', { name: 'Geri çevir' }).click(); await field('Sebep (isteğe bağlı)', 'Bulanık', dialog()); await inDialog('Geri çevir').click(); await toast('Dosya geri çevrildi.');
    await card('gezi.mp4').waitFor({ state: 'detached' });
    await once('**/approve', reply(503, { error: 'Google yoğun' }));
    await card('ses.mp3').getByRole('button', { name: 'Onayla' }).click(); await toast("1 dosya Drive'a kaydedildi.");
    await once('**/approve', reply(409, { error: 'Bağlantı yok', code: 'google' }));
    await page.getByRole('button', { name: /^Hepsini onayla/ }).click(); await toast('Bağlantı yok');
    assert.ok(count("files WHERE status='pending'") > 3);
    await card('rapor.pdf').locator('.item').click(); await inDialog('Kapat').click();
    await page.getByRole('button', { name: /^Hepsini onayla/ }).click(); await toast("dosya Drive'a kaydedildi"); await head('Onay bekleyen iş yok');
    assert.equal(count("files WHERE status IN ('pending','transferring')"), 0);
    await home(); await line('Onay bekleyen iş yok'); await head('Onay bekleyen iş yok');
  });

  await t('yönetici: çöpten geri alma, birim seçmeden yükleyememe, birim süzgeci', async () => {
    await manage('Çöp kutusu'); await page.locator('.item', { hasText: 'Yıl sonu programı' }).click(); await seen('Kalıcı silinme'); await seen('Silen: Ali Deneme');
    await inDialog('Geri al').click(); await toast('Dosya geri alındı.'); await page.locator('.item', { hasText: 'Yıl sonu programı' }).waitFor({ state: 'detached' });
    await home(); await tile('Dosya yükle'); await head('Dosya yükle');
    await phone().click(); await toast('Önce birim seçin.');
    await phone().setInputFiles(image('yonetici.png')); await toast('Önce birim seçin.'); assert.equal(count("files WHERE name='yonetici.png'"), 0);
    await page.locator('.opts button').nth(1).click(); await phone().setInputFiles(image('yonetici.png')); await finished();
    await home(); await tile('Arşiv'); await line('Dosyalar'); await seen('yonetici.png');
    await page.getByLabel('Birim').selectOption({ index: 1 }); await page.getByText('yonetici.png').waitFor({ state: 'detached' });
    await page.getByLabel('Birim').selectOption({ index: 0 }); await seen('yonetici.png');
    await page.locator('.item', { hasText: 'ses.mp3' }).click(); await seen('Onaylayan: Yönetici Deneme'); await inDialog('Kapat').click();
    await page.locator('.item', { hasText: 'gezi.mp4' }).click(); await seen('Sebep: Bulanık'); assert.equal(await dialog().getByRole('link', { name: 'İndir' }).count(), 0); await inDialog('Kapat').click();
    const row = db.prepare("SELECT * FROM files WHERE name='ses.mp3'").get();
    for (let i = 0; i < 65; i++) sql("INSERT INTO files(org_id,id,unit_id,user_id,name,mime,size,hash,note,event_date,status,in_waiting,created_at) VALUES(1,?,?,?,?,?,?,?,?,?,'approved',0,?)", `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`, row.unit_id, row.user_id, 'eski-' + i, 'text/plain', 2 ** 31, 'h', '', '2025-01-01', i);
    await page.reload(); await btn('Daha fazla göster').click(); await seen('eski-0'); await seen('2 GB');
  });

  await t('rapor, kayıt defteri, bekleme alanı', async () => {
    await manage('Birim raporu'); await head('Birim raporu'); await seen('Bu ay dosya göndermeyen');
    await page.getByLabel('Yıl').selectOption('2025'); await page.getByText('Bu ay dosya göndermeyen').waitFor({ state: 'detached' });
    for (let i = 0; i < 90; i++) sql("INSERT INTO log(org_id,at,user_name,action,detail) VALUES(1,?,'Sistem','deneme',?)", Date.now(), 'kayıt ' + i);
    await manage('Kayıt defteri'); await head('Kayıt defteri'); const before = await page.locator('.list .item').count();
    await btn('Daha eskileri göster').click(); await page.waitForFunction((n) => document.querySelectorAll('.list .item').length > n, before);
    await manage('Google Drive'); await seen('Bekleme alanı'); await seen('dolu, sınır');
  });

  /* ---------- toplantılar ---------- */
  const next = async () => { await page.waitForTimeout(550); await page.locator('button.next').click(); };
  const step = (k) => seen(`${k}. adım / 3`);
  const back = async () => { await page.waitForTimeout(550); await btn('Geri dön').click(); }; // two moves within 0.5 s count as a double tap
  const card = (n) => page.locator('section.card', { has: page.getByRole('heading', { name: `${n}. karar`, exact: true }) });
  const opt = (group, name, scope = page) => scope.getByRole('group', { name: group }).getByRole('button', { name, exact: true }).click();
  const unfold = (label, n = 1) => card(n).locator('summary', { hasText: label }).click();
  const minute = (agenda) => db.prepare('SELECT * FROM minutes WHERE agenda LIKE ?').get(`%${agenda}%`);
  await t('tutanak: üç adım, taslak saklanır, kararlar aynı ekranda, onaya gider', async () => {
    await as('ali'); await tile('Tutanak yaz'); await step(1);
    const date = page.getByLabel('Toplantı tarihi');
    await date.fill(''); await next(); await toast('Toplantı tarihini seçin.');
    await date.fill('2099-01-01'); await next(); await toast('ileride olamaz');
    await date.fill('2026-01-15'); await field('Katılanlar (her satıra bir kişi)', 'Ayşe\nFatma'); await next(); await step(2);
    await page.getByLabel(/^Gündem/).fill('Ali gündemi\nİkinci madde'); await field('Notlar', 'Gizli not');
    await page.reload(); await step(2); assert.match(await page.getByLabel(/^Gündem/).inputValue(), /Ali gündemi/);
    await unfold('Son tarih');
    await opt('Ne zamana kadar?', '1 hafta'); await seen('Son tarih: 22 Ocak 2026');
    await opt('Ne zamana kadar?', '1 ay'); await seen('Son tarih: 15 Şubat 2026');
    await opt('Ne zamana kadar?', 'Tarih seç'); await page.getByLabel('Son tarih', { exact: true }).fill('2026-03-01'); await opt('Ne zamana kadar?', 'Tarih yok');
    await opt('Ne zamana kadar?', '2 hafta');
    await unfold('Kim yapacak'); await opt('Kim yapacak?', 'Ayşe'); await opt('Kim yapacak?', 'Fatma'); await opt('Kim yapacak?', 'Fatma');
    await opt('Kim yapacak?', 'Başka kişi'); await field('Sorumlu', 'Hasan, Hüseyin');
    await next(); await toast('Karar metnini yazın.');
    await btn('Bir karar daha ekle').click(); await toast('Karar metnini yazın.');
    await page.getByLabel('1. karar').fill('Halı: yıkanacak');
    await unfold('Birim'); await card(1).getByRole('group', { name: 'Hangi birim?' }).getByRole('button').nth(1).click();
    await btn('Bir karar daha ekle').click(); await page.getByLabel('2. karar').fill('Silinecek karar'); await card(2).getByLabel('Bu karar yapıldı').check();
    await btn('Kararı sil', card(2)).click(); await inDialog('Vazgeç').click(); await btn('Kararı sil', card(2)).click(); await inDialog('Kararı sil').click(); await card(2).waitFor({ state: 'detached' });
    // switching "other person" off drops the typed names
    await unfold('Kim yapacak'); await opt('Kim yapacak?', 'Başka kişi'); await page.getByLabel('Sorumlu', { exact: true }).waitFor({ state: 'detached' }); await opt('Kim yapacak?', 'Başka kişi'); assert.equal(await page.getByLabel('Sorumlu', { exact: true }).inputValue(), ''); await field('Sorumlu', 'Hasan, Hüseyin');
    await next(); await step(3); await seen('Kararlar (1)'); await seen('Ayşe, Hasan, Hüseyin');
    await page.getByRole('button', { name: 'Gündem: değiştir' }).click(); await step(2); await page.getByLabel(/^Gündem/).fill('Ali gündemi\nÜçüncü'); await next(); await step(3);
    await page.getByRole('button', { name: '1. kararı değiştir' }).click(); await step(2); await back(); await step(3);
    await page.goBack(); await step(2); await page.goForward(); await step(3);
    await btn('Onaya gönder').click(); await toast('Tutanak onaya gönderildi.'); await head('toplantısı'); await seen('Yönetici onaylayınca yayınlanır.');
    assert.match(await managerNote(), /toplantısının tutanağı/);
    assert.equal(minute('Ali gündemi').status, 'pending');
  });

  await t('tutanak: taslak silme ve taslak uyarısı; Geri tuşu pencereyi kapatır', async () => {
    await home(); await tile('Tutanak yaz'); await step(1); await field('Katılanlar (her satıra bir kişi)', 'x');
    await home(); await seen('Taslağınız var'); await tile('Arşiv'); await line('Tutanaklar'); await seen('Gönderilmemiş bir taslağınız var'); await btn('Tutanak yaz').click(); await step(1);
    await next(); await step(2); await back(); await step(1);
    await btn('Taslağı sil').click(); await inDialog('Vazgeç').click();
    await btn('Taslağı sil').click(); await dialog().waitFor(); await page.goBack(); await page.locator('dialog').waitFor({ state: 'detached' }); await step(1);
    await btn('Taslağı sil').click(); await inDialog('Taslağı sil').click(); await head('tutanakları'); await page.getByText('Gönderilmemiş').waitFor({ state: 'detached' });
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('dolu'); }; });
    await btn('Tutanak yaz').click(); await step(1); await field('Katılanlar (her satıra bir kişi)', 'y'); await toast('Taslak bu telefonda saklanamıyor'); await seen('Taslak saklanamıyor');
    await page.reload(); await step(1);
  });

  await t('tutanak: geri çevir, düzeltip yeniden gönder, onayla', async () => {
    await as('yonetici'); await seen('1 tutanak'); await btn('Onaylamaya başla').click(); await seen('Tutanaklar (1)');
    await page.locator('.line', { hasText: 'Ali gündemi' }).click(); await head('toplantısı');
    await btn('Geri çevir').click(); await inDialog('Vazgeç').click(); await btn('Geri çevir').click(); await field('Sebep', 'Eksik kalmış', dialog()); await inDialog('Geri çevir').click(); await toast('Tutanak geri çevrildi.'); await seen('Geri çevirme sebebi');
    await as('ali'); await tile('Arşiv'); await line('Tutanaklar'); await page.locator('.item', { hasText: 'Ali gündemi' }).click(); await seen('Eksik kalmış');
    await btn('Düzelt ve yeniden gönder').click(); await step(1); await seen('Geri çevirme sebebi: Eksik kalmış');
    await next(); await next(); await step(3); await btn('Onaya gönder').click(); await toast('onaya gönderildi'); await head('toplantısı');
    await as('yonetici'); await tile('Arşiv'); await line('Tutanaklar'); await seen('1 tutanak onayınızı bekliyor');
    await page.locator('.item', { hasText: 'Ali gündemi' }).click();
    await once('**/approve', reply(409, { error: 'Bu arada değişmiş' }));
    await btn('Onayla').click(); await toast('Bu arada değişmiş'); await btn('Onayla').click(); await toast('Tutanak onaylandı.'); await seen('Onaylayan: Yönetici Deneme');
  });

  await t('tutanak: yazdırma başlığı dosya adı olur, sonra eski başlık döner', async () => {
    await page.evaluate(() => { window.print = () => { window.printed = document.title; }; });
    await btn('PDF / Yazdır').click(); await page.waitForFunction(() => window.printed);
    assert.match(await page.evaluate(() => window.printed), /Toplantı Raporu 15\.01\.2026$/);
    await page.evaluate(() => dispatchEvent(new Event('afterprint'))); assert.equal(await page.title(), 'Emanet');
    const report = await page.locator('.print').textContent();
    for (const s of ['TOPLANTI RAPORU', 'Ali gündemi', 'Halı:', 'Ayşe']) assert.ok(report.includes(s), s);
    assert.ok(!report.includes('ONAYLANMAMIŞ'));
  });

  await t('kararlar: işaretle, yapılanlar, arama, tutanağa git', async () => {
    await home(); await seen('karar gecikti'); await line('karar gecikti'); await head('Kararlar'); await seen('gün gecikti');
    await once('**/api/decisions/*', reply(403, { error: 'Yetki yok' }), 'POST');
    await btn('Yapıldı olarak işaretle').click(); await toast('Yetki yok');
    await btn('Yapıldı olarak işaretle').click(); await toast('Karar yapıldı olarak işaretlendi.'); await seen('Açık karar yok.');
    await opt('Durum', 'Yapılan'); await seen('Halı: yıkanacak'); await btn('Yeniden aç').click(); await toast('Karar yeniden açıldı.'); await seen('Yapılan karar yok.');
    await opt('Durum', 'Açık'); await seen('Halı: yıkanacak');
    await page.getByLabel('Kararlarda ara').fill('bulunmaz'); await seen('Bu aramaya uyan karar yok.');
    await once('**/api/decisions?*', reply(500, { error: 'Kararlar alınamadı' }));
    await page.getByLabel('Kararlarda ara').fill('halı'); await toast('Kararlar alınamadı');
    await page.getByLabel('Kararlarda ara').fill('Halı'); await btn('Tutanağı aç').click(); await head('toplantısı');
    await btn('Yapıldı olarak işaretle').click(); await seen('Yapıldı'); await btn('Yeniden aç').click(); await seen('Açık');
  });

  await t('tutanak: onaylananı yönetici düzenler; eski taslakta hangisinin kalacağı sorulur', async () => {
    const id = minute('Ali gündemi').id;
    await btn('Düzenle').click(); await step(1); await next(); await field('Notlar', 'taslaktaki not');
    sql("UPDATE minutes SET rev='baska', notes='sunucudaki not' WHERE id=?", id);
    await page.reload(); await dialog().waitFor(); await page.keyboard.press('Escape'); await inDialog('Taslağımı kullan').click(); await step(2);
    assert.equal(await page.getByLabel('Notlar').inputValue(), 'taslaktaki not');
    sql("UPDATE minutes SET rev='yine', notes='sunucudaki not' WHERE id=?", id);
    await page.reload(); await inDialog('Güncel halini aç').click(); await step(2);
    assert.equal(await page.getByLabel('Notlar').inputValue(), 'sunucudaki not');
    await field('Notlar', 'son hali'); await next(); await step(3);
    sql("UPDATE minutes SET rev='ucuncu' WHERE id=?", id);
    await btn('Kaydet').click(); await toast('Tutanak bu arada değişmiş'); await inDialog('Taslağımı kullan').click(); await step(3);
    await btn('Kaydet').click(); await toast('Kaydedildi.'); await head('toplantısı'); await seen('son hali');
  });

  await t('ŞYK tutanağı: yoklama görev listesinden gelir, kişiler karara seçilir', async () => {
    await home(); await tile('Tutanak yaz'); await step(1);
    await seen('Yoklama'); await page.getByRole('button', { name: 'Uydurma Bir: geldi' }).click(); await seen('1 geldi');
    await page.getByRole('button', { name: 'Uydurma Bir: gelmedi' }).click(); await seen('1 gelmedi'); await page.getByRole('button', { name: 'Uydurma Bir: gelmedi' }).click();
    await page.getByRole('button', { name: 'Uydurma Bir: geldi' }).click();
    await page.getByRole('button', { name: 'Uydurma İki: gelmedi' }).click();
    await field('Rıdvan Dersi (isteğe bağlı)', 'Sabır'); await field('Misafirler (isteğe bağlı, her satıra bir kişi)', 'Misafir Kişi');
    await next(); await step(2); await page.getByLabel(/gündem/).fill('Kurul gündemi');
    await page.getByLabel('1. karar').fill('Kurul kararı'); await unfold('Kim yapacak'); await opt('Kim yapacak?', 'ŞYK'); await opt('Kim yapacak?', 'Uydurma Bir');
    // everybody on the list can be chosen, also those who were absent
    await card(1).getByRole('button', { name: 'Uydurma Dört', exact: true }).waitFor(); await next(); await step(3);
    await seen('Geldi (1): Uydurma Bir'); await seen('Gelmedi (1): Uydurma İki');
    // the first answer is lost: sending again finds the minute on the server and carries on editing it
    await once('**/api/minutes', async (r) => { await r.fetch(); await r.abort(); }, 'POST');
    await btn('Onaya gönder').click(); await toast('İnternet bağlantısı yok');
    await btn('Onaya gönder').click(); await toast('daha önce gönderilmiş'); await inDialog('Taslağımı kullan').click(); await head('Tutanağı düzenle'); await step(1);
    await next(); await next(); await btn('Onaya gönder').click(); await toast('onaya gönderildi'); await head('toplantısı');
    assert.equal(count("minutes WHERE agenda='Kurul gündemi'"), 1);
    await btn('Onayla').click(); await toast('onaylandı'); await seen('Rıdvan Dersi'); await seen('Misafirler');
    assert.match(await page.locator('.print').textContent(), /ŞYK TOPLANTI RAPORU.*|Misafir Kişi/);
  });

  await t('tutanak: görev listesi alınamazsa veya boşsa söylenir', async () => {
    await home(); await once('**/api/admin/roster', reply(500, { error: 'x' }));
    await tile('Tutanak yaz'); await seen('Kişi listesi alınamadı.'); await btn('Taslağı sil').click(); await inDialog('Taslağı sil').click();
    await home(); await once('**/api/admin/roster', reply(200, { rows: [] }));
    await tile('Tutanak yaz'); await seen('Kişi listesi boş.'); await btn('Taslağı sil').click(); await inDialog('Taslağı sil').click();
    await home(); await once('**/api/admin/roster', reply(200, { rows: [] }));
    await tile('Tutanak yaz'); await seen('Kişi listesi boş.');
    // a new minute always follows today's list; switching to a unit hides the board fields
    await page.reload(); await seen('✓ geldi, − gelmedi');
    await page.getByRole('group', { name: 'Birim' }).getByRole('button').nth(1).click(); await page.getByText('Rıdvan Dersi').waitFor({ state: 'detached' });
    await btn('Taslağı sil').click(); await inDialog('Taslağı sil').click();
    // a saved ŞYK minute keeps its own (here empty) list until the admin adds today's
    sql("UPDATE minutes SET attendance='' WHERE agenda='Kurul gündemi'");
    await home(); await tile('Arşiv'); await line('Tutanaklar'); await page.locator('.item', { hasText: 'Kurul gündemi' }).click(); await btn('Düzenle').click();
    await btn('Kişi listesini ekle').click(); await seen('3 boş'); await btn('Taslağı sil').click(); await inDialog('Taslağı sil').click();
  });

  await t('tutanak: yönetici siler', async () => {
    await home(); await tile('Arşiv'); await line('Tutanaklar'); await page.locator('.item', { hasText: 'Kurul gündemi' }).click();
    await btn('Tutanağı sil').click(); await inDialog('Vazgeç').click();
    await once('**/delete', reply(409, { error: 'Silinemedi' }));
    await btn('Tutanağı sil').click(); await inDialog('Sil').click(); await toast('Silinemedi');
    await btn('Tutanağı sil').click(); await inDialog('Sil').click(); await toast('Tutanak silindi.'); await head('Tutanaklar');
    await page.getByText('Kurul gündemi').waitFor({ state: 'detached' });
  });

  /** Presses "Kayıtları indir" and returns the saved file. */
  const download = async () => {
    const [d] = await Promise.all([page.waitForEvent('download'), btn('Kayıtları indir').click()]);
    assert.match(d.suggestedFilename(), /^emanet-kayitlar-\d{4}-\d\d-\d\d\.html$/);
    return readFileSync(await d.path(), 'utf8');
  };
  await t('kayıtları indirme: yönetici her şeyi, birim kullanıcısı yalnız görebildiğini alır', async () => {
    sql("UPDATE minutes SET notes='<img src=x onerror=alert(1)>' WHERE agenda LIKE '%Ali gündemi%'");
    await manage('Kayıtları indir veya sil'); await head('Kayıtlar');
    await once('**/api/admin/log?*', reply(500, { error: 'Kayıt okunamadı' }));
    await btn('Kayıtları indir').click(); await seen('İndirilemedi: Kayıt okunamadı');
    let release; const held = new Promise((r) => { release = r; });
    await once('**/api/minutes?*', async (r) => { await held; await r.fallback(); });
    const running = page.waitForEvent('download');
    await btn('Kayıtları indir').click(); await seen('İndiriliyor');
    await home(); await line('Rapor ve yönetim'); await line('Kayıtları indir veya sil'); await seen('İndiriliyor. Tutanaklar okunuyor');
    assert.ok(await btn('Kayıtları indir').isDisabled(), 'still running');
    release(); await running; await seen('Dosya hazır.'); assert.ok(await btn('Kayıtları indir').isEnabled());
    const whole = await download();
    for (const text of ['Ali gündemi', 'Yayınlanan kararlar', 'Kayıt defteri', 'Kullanıcılar', 'Uydurma Bir', 'yonetici.png', 'kayıt 0', '&lt;img src=x']) assert.ok(whole.includes(text), text);
    assert.ok(!whole.includes('<img'), 'text stays text');
    assert.match(whole, new RegExp(`Yönetici Deneme, \\d{1,2} \\S+ ${new Date().getFullYear()}`), 'the year is written');
    assert.ok(!whole.includes('Kurul gündemi'), 'a deleted minute is not included');
    await as('ali'); await btn('Hesap').click(); await inDialog('Kayıtları indir veya sil').click(); await head('Kayıtlar');
    const mine = await download();
    assert.ok(mine.includes('Ali gündemi') && mine.includes('Bütün yayınlanan kararlar'));
    for (const text of ['Kayıt defteri', 'Kullanıcılar', 'yonetici.png']) assert.ok(!mine.includes(text), text);
    await as('yonetici');
  });

  await t('uygulama olarak ekle: önce adımlar, tarayıcı sorabiliyorsa onun sorusu; altta yapanın adı', async () => {
    await page.goto(new URL('/', page.url()).href); await page.waitForSelector('lt-foot .add');
    assert.match(await page.locator('lt-foot .by').textContent(), /Yapan: LT Digital/);
    await page.click('lt-foot .add');
    assert.equal(await page.locator('lt-foot dialog li').count(), 3);
    await page.click('lt-foot dialog button');
    await page.waitForSelector('lt-foot dialog', { state: 'detached' });
    await page.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = async () => { window.asked = (window.asked || 0) + 1; }; e.userChoice = Promise.resolve({}); dispatchEvent(e); });
    await page.click('lt-foot .add');
    assert.equal(await page.evaluate(() => window.asked), 1);
    assert.equal(await page.locator('lt-foot dialog').count(), 0);
    await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
    assert.equal(await page.locator('lt-foot .add').count(), 0); // nothing left to add
  });

  await t('yorum: boş gönderilmez, gitmezse yazı durur, giden yorumda uygulama adı vardır', async () => {
    const sent = []; let status = 403;
    await page.route('https://firestore.googleapis.com/**', (r) => { sent.push(r.request().postDataJSON().writes[0].update.fields); return r.fulfill({ status, json: {}, headers: { 'access-control-allow-origin': '*' } }); });
    await btn('Hesap').click(); await inDialog('Yorum yaz').click();
    await page.click('.lt-fb .fb-go');
    assert.match(await page.textContent('.lt-fb .fb-say'), /Önce/);
    assert.equal(sent.length, 0);
    await page.fill('.lt-fb textarea', 'Deneme yorumu');
    await page.click('.lt-fb .fb-go');
    await page.waitForSelector('.lt-fb .fb-say.bad');
    assert.equal(await page.inputValue('.lt-fb textarea'), 'Deneme yorumu'); // kept when sending fails
    status = 200;
    await page.click('.lt-fb .fb-go');
    await page.waitForSelector('.lt-fb .fb-say.good');
    assert.deepEqual([sent.at(-1).app.stringValue, sent.at(-1).text.stringValue], ['Emanet', 'Deneme yorumu']);
    await page.click('.lt-fb .fb-x');
    assert.equal(await page.locator('.lt-fb').count(), 0);
    // The phone's Back closes only the window: the page behind stays
    const before = await page.evaluate(() => [location.href, document.querySelector('h1, h2')?.textContent].join());
    await page.evaluate(() => ltFeedback()); await page.waitForSelector('.lt-fb textarea');
    await page.evaluate(() => history.back()); await page.waitForSelector('.lt-fb', { state: 'detached' });
    assert.equal(await page.evaluate(() => [location.href, document.querySelector('h1, h2')?.textContent].join()), before);
    // Without internet the message stays and nothing is sent; a tap outside closes the window
    const count = sent.length;
    await page.evaluate(() => { ltFeedback(); Object.defineProperty(navigator, 'onLine', { value: false, configurable: true }); });
    await page.fill('.lt-fb textarea', 'Sonra gidecek'); await page.click('.lt-fb .fb-go');
    assert.match(await page.textContent('.lt-fb .fb-say.bad'), /İnternet/);
    assert.equal(sent.length, count);
    await page.evaluate(() => { delete navigator.onLine; document.querySelector('.lt-fb').click(); });
    assert.equal(await page.locator('.lt-fb').count(), 0);
    await page.unroute('https://firestore.googleapis.com/**');
    await flush();
  });

  await t('uyarılar: bekleyen dosya varken Drive hesabı değiştirme sorulur', async () => {
    const id = '20000000-0000-0000-0000-000000000000';
    sql("INSERT INTO files(org_id,id,unit_id,user_id,name,mime,size,hash,note,event_date,status,created_at) SELECT 1,?,unit_id,user_id,'bekleyen.txt','text/plain',5,'h','','2025-01-01','pending',? FROM files LIMIT 1", id, Date.now());
    await manage('Google Drive'); await seen('onay bekleyen dosyalar onaylanamaz');
    await btn('Yeniden bağla').click(); await inDialog('Vazgeç').click();
    await btn('Yeniden bağla').click(); await inDialog('Yine de devam et').click(); await toast('Google Drive bağlandı.');
    sql('DELETE FROM files WHERE id=?', id);
  });

  await t('uzun tutanak listesi sayfa sayfa gelir', async () => {
    const m = minute('Ali gündemi');
    await home(); await tile('Arşiv'); await line('Tutanaklar');
    for (let i = 0; i < 65; i++) sql("INSERT INTO minutes(org_id,id,unit_id,user_id,meeting_date,agenda,status,rev,created_at,updated_at) VALUES(1,?,?,?,'2025-01-01','eski',?,'r',0,0)", `10000000-0000-0000-0000-${String(i).padStart(12, '0')}`, m.unit_id, m.user_id, 'approved');
    await page.reload(); await head('Tutanaklar'); const before = await page.locator('.list .item').count();
    await btn('Daha fazla göster').click(); await page.waitForFunction((n) => document.querySelectorAll('.list .item').length > n, before);
    await page.locator('.bar .pill', { hasText: 'Arşiv' }).click(); await head('Arşiv');
  });

  await t('oturum kapanmışsa: gönderimde taslak korunur, ekran açarken girişe dönülür', async () => {
    await as('ali'); await tile('Tutanak yaz'); await next(); await page.getByLabel(/^Gündem/).fill('oturumsuz'); await next(); await step(3);
    sql('DELETE FROM sessions');
    await btn('Onaya gönder').click(); await toast('Oturumunuz kapanmış');
    await page.locator('.bar .pill', { hasText: 'Ana sayfa' }).click(); await head('Emanet');
    await field('Kullanıcı adı', 'ali'); await field('Şifre', keys.ali); await btn('Giriş yap').click(); await seen('adım / 4').catch(() => head('Merhaba'));
  });

  await t('ekran açılamazsa tekrar denenir; yönetici ekranı adresi birim kullanıcısına açılmaz', async () => {
    await home(); await once('**/api/decisions?*', reply(500, { error: 'x' }));
    await once('**/api/files?*', reply(500, { error: 'Sunucu hatası' }));
    await once('**/api/minutes?*', reply(500, { error: 'Liste yok' }));
    await tile('Arşiv'); await line('Tutanaklar'); await seen('Liste yok'); await btn('Tekrar dene').click(); await head('tutanakları');
    await page.evaluate(() => { history.pushState({ tab: 'users', arg: null, d: 9 }, '', '#users'); }); await page.reload(); await head('Merhaba');
    await page.evaluate(() => { history.pushState({ tab: 'users', arg: null, d: 9 }, '', '#users'); history.pushState({ tab: 'archive', arg: null, d: 10 }, '', '#archive'); dispatchEvent(new PopStateEvent('popstate', { state: { tab: 'users', arg: null, d: 9 } })); }); await head('Merhaba');
  });

  await t('aynı sayfada başka hesap açılırsa öncekinin ekranı ve kuyruğu kalmaz', async () => {
    await as('ali'); 
    await home(); await context.clearCookies(); await tile('Arşiv'); await line('Tutanaklar'); await head('Emanet');
    await field('Kullanıcı adı', 'yonetici'); await field('Şifre', keys.yonetici);
    await flush(); await Promise.all([page.waitForEvent('load'), btn('Giriş yap').click()]); await head('Merhaba'); await seen('Yönetici Deneme');
    await tile('Dosya yükle'); let hold; const gate = new Promise((r) => { hold = r; });
    await page.route(`${G}/sess/**`, async (r) => { await gate; await r.abort().catch(() => {}); });
    await page.locator('.opts button').first().click(); await phone().setInputFiles(image('yarim.png')); await seen('1 dosya yükleniyor');
    await home(); await btn('Hesap').click(); await inDialog('Çıkış yap').click(); await seen('Yükleme sürüyor'); await inDialog('Vazgeç').click(); await inDialog('Kapat').click();
    page.once('dialog', (d) => d.accept());
    await btn('Hesap').click(); await inDialog('Çıkış yap').click(); await flush(); await inDialog('Çıkış yap').click(); await head('Emanet'); hold();
  });

  assert.deepEqual(errors, [], 'no page errors');
  await t('davet edilen kurum: hesap açar, kurulumu adım adım tamamlar, diğer kurumu görmez', async () => {
    await as('yonetici'); await line('Rapor ve yönetim'); await line('Kurum davet et');
    const link = (await dialog().locator('pre.secret').textContent()).trim(); await inDialog('Kapat').click();
    await context.clearCookies(); await page.goto('about:blank'); await page.goto(link); await head('Emanet');
    await field('Cami, dernek veya kurum adı', 'Deneme Derneği'); await page.getByLabel('Türü').selectOption('dernek');
    await field('Adınız soyadınız', 'Yeni Yönetici'); await field('Kullanıcı adı', 'yeniyonetici'); await field('Şifre (en az 8 karakter)', 'sifre-98765'); await btn('Hesabı aç').click();
    await head('Birimler'); await field('Birimler', 'Gençlik\nEğitim'); await btn('Kaydet ve devam et').click();
    await head('Kişiler'); await field('Kişiler', 'Kişi Bir - Başkan\nKişi İki'); await btn('Kaydet ve devam et').click();
    await head('Birim sorumluları');
    const unit = page.locator('section.card', { has: page.getByRole('heading', { name: 'Gençlik' }) });
    await field('Sorumlunun adı soyadı', 'Sorumlu Kişi', unit); await field('Kullanıcı adı', 'genclik', unit); await btn('Hesap aç', unit).click();
    await seen('Sorumlu Kişi için giriş bilgisi'); await inDialog('Kapat').click(); await btn('Devam et').click();
    await head('Google Drive'); await page.screenshot({ path: process.env.SHOT || '/dev/null', type: 'png' }).catch(() => {});
    await btn('Kurulumu bitir').click(); await toast('Kurulum tamamlandı.'); await head('Merhaba'); await seen('Deneme Derneği');
    assert.equal(count("roster WHERE org_id=2"), 2);
    await tile('Kararlar'); await seen('Açık karar yok.');
  });
  await t('kurucu: kurumlar, şifre sıfırlama bağlantısı, durdurma; kurum bilgisi', async () => {
    await as('yonetici'); await line('Rapor ve yönetim'); await line('Kurum bilgisi');
    await field('Cami, dernek veya kurum adı', 'Deneme Camisi'); await btn('Kaydet').click(); await toast('Kaydedildi.');
    await line('Kurumlar'); await head('Kurumlar');
    const other = page.locator('section.card', { has: page.getByRole('heading', { name: 'Deneme Derneği' }) });
    await btn('Yeni Yönetici: şifre sıfırla', other).click(); await inDialog('Bağlantı oluştur').click();
    const link = (await dialog().locator('pre.secret').textContent()).trim(); await inDialog('Kapat').click();
    await btn('Durdur', other).click(); await inDialog('Durdur').click(); await toast('Kurum durduruldu.'); await btn('Yeniden aç', other).click(); await toast('Kurum yeniden açıldı.');
    await context.clearCookies(); await page.goto('about:blank'); await page.goto(link); await head('Yeni şifre');
    await field('Yeni şifre (en az 8 karakter)', 'baska-sifre-1'); await field('Yeni şifre, tekrar', 'baska-sifre-1'); await btn('Şifreyi kaydet').click(); await head('Merhaba');
    await context.clearCookies(); await page.goto('about:blank'); await page.goto(link); await seen('süresi dolmuş');
  });
  console.log(`\n${n} tarayıcı testi geçti`);
} catch (e) {
  console.error(e); console.error('page errors:', errors);
  await page.screenshot({ path: '/tmp/emanet-ui-fail.png' }).catch(() => {});
  process.exitCode = 1;
} finally {
  coverage.push(...await page.coverage.stopJSCoverage().catch(() => []));
  if (process.env.BROWSER_COVERAGE) writeFileSync(join(process.env.BROWSER_COVERAGE, 'browser.json'), JSON.stringify(coverage.map(({ url, functions }) => ({ url, functions }))));
  await browser.close();
  app.close(); app.closeAllConnections(); google.close(); google.closeAllConnections();
}
