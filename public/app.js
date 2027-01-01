import { Uploader } from './upload.js';
import { call, deriveKey, h, size, when, day, toast, ask, kind, icon, row, question, picker, tellManager } from './lib.js';
import { meetingPages } from './meetings.js';
import { buildExport, saveFile } from './export.js';

const app = document.getElementById('app');
const S = { me: null, org: null, units: [], board: null, today: '', over: null };
const SCREENS = ['home', 'upload', 'archive', 'files', 'decisions', 'minutes', 'minute', 'write', 'backup'];
const ADMIN_SCREENS = ['review', 'manage', 'report', 'users', 'units', 'trash', 'log', 'settings', 'roster', 'logo', 'org', 'wizard', 'orgs'];
const STATUS = { pending: 'Onay bekliyor', transferring: "Drive'a gidiyor", approved: "Drive'da", rejected: 'Geri çevrildi', deleted: 'Silindi' };
const isAdmin = () => S.me.role === 'admin';
const uploader = new Uploader(() => { drawQueue(); drawUploadNote(); });

/* ---------- giriş ---------- */
const field = (label, attrs) => h('label', {}, label, h('input', attrs));
function form(fields, button, submit) {
  const b = h('button', { class: 'btn main wide' }, button);
  return h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault(); b.disabled = true;
    try { await submit(Object.fromEntries(new FormData(e.target))); } catch (err) { toast(err.message); } finally { b.disabled = false; }
  } }, ...fields, b);
}
const newPass = (name, label) => field(label, { name, type: 'password', minlength: 8, required: true, autocomplete: 'new-password' });
const userField = () => field('Kullanıcı adı', { name: 'username', required: true, autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' });
const gate = (title, sub, content) => app.replaceChildren(h('div', { class: 'login' }, h('img', { src: '/icon.svg', alt: '' }), h('div', {}, h('h1', {}, title), h('p', { class: 'soft' }, sub)), content));

function loginPage() {
  gate('Emanet', 'Birimlerin rapor, fotoğraf ve video arşivi', h('div', { class: 'stack' },
    form([userField(), field('Şifre', { name: 'p', type: 'password', required: true, autocomplete: 'current-password' })], 'Giriş yap', async (v) => {
      await call('/login', { body: { username: v.username, key: await deriveKey(v.username, v.p) } }); await start();
    }), h('p', { class: 'soft' }, 'Şifrenizi unuttuysanız yöneticiniz yeni şifre verir.')));
}
function setupPage() {
  gate('İlk kurulum', 'Yönetici hesabını oluşturun. Bu ekran bir kez açılır.', h('div', { class: 'stack' }, noReset(), form([
    field('Kurulum anahtarı', { name: 'setup', type: 'password', required: true, autocomplete: 'off' }), field('Adınız soyadınız', { name: 'name', required: true, autocomplete: 'name' }), userField(), newPass('p', 'Şifre (en az 8 karakter)'),
  ], 'Yönetici hesabını oluştur', async (v) => {
    await call('/setup', { body: { setup: v.setup, name: v.name, username: v.username, key: await deriveKey(v.username, v.p) } }); await start();
  })));
}
const KINDS = [['cami', 'Cami'], ['dernek', 'Dernek'], ['kurum', 'Kurum']];
const kindSelect = (current) => h('label', {}, 'Türü', h('select', { name: 'kind' }, ...KINDS.map(([v, l]) => h('option', { value: v, selected: v === current }, l))));
const orgField = (value = '') => field('Cami, dernek veya kurum adı', { name: 'org', required: true, maxlength: 80, value });
async function resetPage(token) {
  let who;
  try { who = await call('/reset/info', { body: { token } }); } catch (e) { return gate('Emanet', e.message, h('button', { class: 'btn main', onclick: () => { history.replaceState(null, '', '/'); start(); } }, 'Giriş ekranı')); }
  gate('Yeni şifre', `${who.name} (${who.username})`, form([newPass('p', 'Yeni şifre (en az 8 karakter)'), newPass('p2', 'Yeni şifre, tekrar')], 'Şifreyi kaydet', async (v) => {
    if (v.p !== v.p2) throw new Error('Yeni şifreler aynı değil.');
    await call('/reset', { body: { token, key: await deriveKey(who.username, v.p) } }); history.replaceState(null, '', '/'); await start();
  }));
}
function joinPage(invite) {
  gate('Emanet', 'Kurumunuz için hesap açın', form([
    orgField(), kindSelect('cami'), field('Adınız soyadınız', { name: 'name', required: true, autocomplete: 'name' }), userField(), newPass('p', 'Şifre (en az 8 karakter)'),
  ], 'Hesabı aç', async (v) => {
    await call('/join', { body: { invite, org: v.org, kind: v.kind, name: v.name, username: v.username, key: await deriveKey(v.username, v.p) } });
    history.replaceState(null, '', '/'); await start();
  }));
}
// The one account nobody else can give a new password (docs/KARARLAR.md).
const noReset = () => h('div', { class: 'note' }, h('p', {}, 'Bu hesabın şifresi unutulursa uygulama içinden sıfırlanamaz; yönetim ekranlarına girilemez. Şifreyi güvenli bir yerde saklayın.'));
const passwordForm = (done) => form([field('Şu anki şifre', { name: 'old', type: 'password', required: true, autocomplete: 'current-password' }), newPass('p', 'Yeni şifre (en az 8 karakter)'), newPass('p2', 'Yeni şifre, tekrar')], 'Şifreyi değiştir', async (v) => {
  if (v.p !== v.p2) throw new Error('Yeni şifreler aynı değil.');
  await call('/password', { body: { old: await deriveKey(S.me.username, v.old), key: await deriveKey(S.me.username, v.p) } });
  toast('Şifreniz değişti.'); done();
});

/* ---------- navigation ---------- */
// Every screen is one entry of the browser history, so that the back button (and Android's) goes to the screen before.
// d is how deep the entry lies; the home screen is 0. The write screen adds its step to the entry.
let cur = { tab: 'home', arg: null, d: 0 }, main, pending = null, onView = null;
const hashOf = (s) => s.tab === 'home' ? location.pathname : `#${s.tab}${s.arg ? '/' + s.arg : ''}`;
function setView(patch, push) {
  cur = { ...cur, ...patch, d: push ? cur.d + 1 : cur.d };
  history[push ? 'pushState' : 'replaceState'](cur, '', hashOf(cur));
}
/** Opens a screen. Opening the screen that is already shown only refreshes it. */
function go(tab, arg = null, { replace = false } = {}) {
  const same = tab === cur.tab && arg === cur.arg, st = same ? cur : { tab, arg, d: replace ? cur.d : cur.d + 1 };
  history[replace || same ? 'replaceState' : 'pushState'](st, '', hashOf(st));
  cur = st; return render();
}
/** Returns to depth d in the history and shows the screen there instead of what was there. */
function leaveTo(d, tab, arg = null) {
  const delta = Math.max(0, d) - cur.d;
  if (delta >= 0) return go(tab, arg, { replace: true });
  const moving = pending; pending = { tab, arg };
  if (!moving) history.go(delta); // a second tap must not go back twice
}
addEventListener('popstate', (e) => {
  if (!S.me || S.me.mustChange) return;
  const st = e.state || { tab: 'home', arg: null, d: 0 };
  if (pending) { const p = pending; pending = null; cur = st; go(p.tab, p.arg, { replace: true }); return; }
  // With a dialog open, "back" closes the dialog and stays on the screen.
  const open = document.querySelectorAll('dialog[open]');
  if (open.length) { for (const d of open) d.close(); history.pushState(cur, '', hashOf(cur)); return; }
  const inside = onView && st.tab === 'write' && cur.tab === 'write' && st.arg === cur.arg;
  cur = st;
  if (inside) onView(); else render();
});
const meetings = meetingPages({ S, go, leaveTo, modal, form, field, view: () => cur, setView, watchView: (fn) => { onView = fn; } });

/* ---------- iskelet ---------- */
let signedIn = 0;
const linkIn = () => /^#(davet|sifre)=([a-f0-9]{64})$/.exec(location.hash);
addEventListener('hashchange', () => { if (linkIn()) start(); });
async function start() {
  const link = linkIn();
  if (link) {
    // the link is for somebody who is not signed in here
    const signed = await call('/me').then(() => true, () => false);
    if (!signed) return link[1] === 'davet' ? joinPage(link[2]) : resetPage(link[2]);
    return gate('Emanet', 'Bu bağlantıyı kullanmak için önce çıkış yapın.', h('div', { class: 'stack' },
      h('button', { class: 'btn main', onclick: async () => { await call('/logout', { body: {} }); location.reload(); } }, 'Çıkış yap ve devam et'),
      h('button', { class: 'btn', onclick: () => { history.replaceState(null, '', '/'); location.reload(); } }, 'Vazgeç')));
  }
  let r;
  try { r = await call('/me'); } catch (e) {
    if (e.status !== 401) return gate('Bağlanılamadı', e.message, h('button', { class: 'btn main', onclick: start }, 'Tekrar dene'));
    return (await call('/setup')).needed ? setupPage() : loginPage();
  }
  // Someone else signing in on the same page (expired session) must not inherit cached screens or the upload queue
  if (signedIn && signedIn !== r.user.id) {
    // empty first: a "leave page?" prompt would let the previous person's uploads carry on under the new account
    uploader.clear(); approving = null; await sharedStore.clear();
    history.replaceState(null, '', '/'); return location.reload();
  }
  signedIn = r.user.id;
  S.me = r.user; S.org = r.org; S.units = r.units; S.board = r.board; S.today = r.today;
  if (S.me.mustChange) return gate('Yeni şifre belirleyin', 'İlk girişte size verilen şifreyi değiştirin.', passwordForm(start));
  const g = new URLSearchParams(location.search).get('google');
  const home = { tab: 'home', arg: null, d: 0 };
  const shared = new URLSearchParams(location.search).get('paylas');
  if (shared) {
    cur = home; history.replaceState(cur, '', '/');
    if (shared !== 'tamam') toast(shared === 'bos' ? 'Paylaşılan dosya boş görünüyor.' : 'Paylaşılan dosya alınamadı. Uygulamayı bir kez açıp yeniden paylaşın.');
    else if (!isAdmin() || S.org.setupDone) return go('upload');
  }
  if (g) {
    cur = home; history.replaceState(cur, '', '/'); toast(g === 'ok' ? 'Google Drive bağlandı.' : g);
    return isAdmin() && !S.org.setupDone ? go('wizard', '4') : go('settings');
  }
  // a new organisation starts in the setup wizard
  if (isAdmin() && !S.org.setupDone && !history.state) { cur = home; history.replaceState(cur, '', '/'); return go('wizard', '1'); }
  // After a reload (or signing in again) the history entry still says where the user was.
  const st = history.state;
  cur = st && (SCREENS.includes(st.tab) || (isAdmin() && ADMIN_SCREENS.includes(st.tab))) ? st : home;
  history.replaceState(cur, '', hashOf(cur));
  return render();
}
async function render() {
  // Old history entries can point at admin screens
  if (!isAdmin() && ADMIN_SCREENS.includes(cur.tab)) { cur = { tab: 'home', arg: null, d: cur.d }; history.replaceState(cur, '', hashOf(cur)); }
  const { tab, arg } = cur;
  onView = null; queueBox = null; uploadNote = null;
  main = h('main', { class: tab === 'home' ? 'home' : '' }, h('p', { class: 'empty' }, 'Yükleniyor'));
  drawShell(); scrollTo(0, 0);
  const mine = main, alive = () => mine === main;
  try {
    if (isAdmin()) S.over = await call('/admin/overview');
    if (!alive()) return;
    const pages = { home: homePage, upload: uploadPage, archive: archivePage, files: () => filesPage(), review: reviewPage, report: reportPage, manage: managePage,
      backup: backupPage, users: usersPage, units: unitsPage, roster: rosterPage, logo: logoPage, org: orgPage, orgs: orgsPage, wizard: wizardPage, trash: () => filesPage(true), log: logPage, settings: settingsPage, ...meetings };
    const page = await pages[tab](arg, alive);
    if (alive()) main.replaceChildren(...page.filter(Boolean));
  } catch (e) {
    if (e.status === 401) { S.me = null; return loginPage(); }
    if (alive()) main.replaceChildren(h('div', { class: 'note bad' }, h('p', {}, e.message), h('button', { class: 'btn', onclick: () => render() }, 'Tekrar dene')));
  }
}
// The second way out of a screen, next to "Ana sayfa".
const UP = { files: ['archive', 'Arşiv'], minutes: ['archive', 'Arşiv'], minute: ['minutes', 'Tutanaklar'],
  report: ['manage', 'Yönetim'], users: ['manage', 'Yönetim'], units: ['manage', 'Yönetim'], trash: ['manage', 'Yönetim'], log: ['manage', 'Yönetim'], settings: ['manage', 'Yönetim'], roster: ['manage', 'Yönetim'], logo: ['manage', 'Yönetim'], org: ['manage', 'Yönetim'], orgs: ['manage', 'Yönetim'] };
function drawShell() {
  if (cur.tab === 'home') return app.replaceChildren(main);
  const up = cur.tab === 'backup' && isAdmin() ? ['manage', 'Yönetim'] : UP[cur.tab];
  app.replaceChildren(h('header', { class: 'bar' },
    h('button', { class: 'pill', onclick: () => leaveTo(0, 'home') }, icon('back'), 'Ana sayfa'),
    up ? h('button', { class: 'pill quiet', onclick: () => go(up[0]) }, up[1]) : null), main);
}
function modal(...content) {
  const d = h('dialog', {}, h('div', { class: 'stack' }, ...content));
  d.addEventListener('close', () => d.remove()); d.addEventListener('click', (e) => e.target === d && d.close());
  document.body.append(d); d.showModal(); return d;
}
function accountDialog() {
  const d = modal(h('h2', {}, S.me.name), h('p', { class: 'soft' }, [S.me.title, S.me.unit, S.me.username].filter(Boolean).join(', ')), h('h3', {}, 'Şifre değiştir'), S.me.owner ? noReset() : null, passwordForm(() => d.close()),
    h('button', { class: 'btn', onclick: () => { d.close(); go('backup'); } }, 'Kayıtları indir veya sil'),
    h('button', { class: 'btn', onclick: () => { d.close(); window.ltFeedback(); } }, 'Yorum yaz'),
    h('button', { class: 'btn', onclick: async () => {
      if (uploader.busy() && !await ask('Yükleme sürüyor. Çıkarsanız yarım kalır.', 'Çıkış yap')) return;
      await call('/logout', { body: {} }); await sharedStore.clear(); history.replaceState(null, '', '/'); location.reload();
    } }, 'Çıkış yap'), h('button', { class: 'btn', onclick: () => d.close() }, 'Kapat'));
}

/* ---------- ana sayfa ---------- */
let uploadNote;
function drawUploadNote() {
  if (!uploadNote) return;
  const left = uploader.items.filter((i) => !['done', 'skipped', 'error'].includes(i.state)).length, failed = uploader.items.filter((i) => i.state === 'error').length;
  uploadNote.hidden = !left && !failed;
  uploadNote.replaceChildren(...(uploadNote.hidden ? [] : [row(failed && !left ? 'warn' : 'upload', left ? `${left} dosya yükleniyor` : `${failed} dosya gönderilemedi`, () => go('upload'), { sub: left ? 'Bitene kadar uygulama açık kalsın' : 'Açıp tekrar deneyin', cls: 'info' })]));
}
const tile = (cls, iconName, title, sub, tab) => h('button', { class: `tile ${cls}`, onclick: () => go(tab) }, icon(iconName), h('span', {}, h('b', {}, title), h('small', {}, sub)));
async function homePage() {
  // The counts are extra: the screen works without them.
  const n = await call('/home').catch((e) => { if (e.status === 401) throw e; return null; });
  const o = isAdmin() ? S.over : null, jobs = o ? o.waiting + o.minutes : 0;
  let draft = false; try { draft = !!localStorage.getItem(`emanet.minute.${S.me.id}.new`); } catch { /* storage blocked */ }
  uploadNote = h('div', {}); drawUploadNote();
  return [
    h('div', { class: 'hd' }, h('div', { class: 'grow' }, S.org?.name ? h('p', { class: 'soft' }, S.org.name) : null, h('h1', {}, 'Merhaba,', h('br', {}), S.me.name), isAdmin() ? null : h('p', { class: 'soft' }, `${S.me.unit} birimi`)),
      h('button', { class: 'acct', onclick: accountDialog }, icon('user'), 'Hesap')),
    uploadNote,
    isAdmin() && !S.org.setupDone ? row('sliders', 'Kurulumu tamamlayın', () => go('wizard', '1'), { sub: 'Birimler, kişiler, sorumlular', cls: 'info' }) : null,
    jobs ? h('section', { class: 'alert' }, h('div', { class: 'alert-h' }, h('span', { class: 'dot' }, jobs), h('div', {}, h('b', {}, 'iş onayınızı bekliyor'),
      h('span', { class: 'soft' }, [o.waiting && `${o.waiting} dosya`, o.minutes && `${o.minutes} tutanak`].filter(Boolean).join(' ve ')))),
    h('button', { class: 'btn dark wide', onclick: () => go('review') }, 'Onaylamaya başla', icon('next'))) : null,
    o && !o.google ? row('warn', 'Google Drive bağlı değil', () => go('settings'), { sub: 'Dosya yüklenemez ve onaylanamaz', cls: 'late' }) : null,
    o?.summary.items.length ? row('file', `Günlük özet: ${o.summary.items.length} dosya silindi`, () => go('review'), { sub: 'Bakıp "Gördüm" deyin', cls: 'warnline' }) : null,
    n?.overdue ? row('warn', `${n.overdue} karar gecikti`, () => go('decisions'), { sub: isAdmin() ? 'Kararlara bakın' : 'Biriminizin kararlarına bakın', cls: 'late' }) : null,
    h('div', { class: 'tiles' },
      tile('t1', 'pencil', 'Tutanak yaz', draft ? 'Taslağınız var' : '3 kısa adım', 'write'),
      tile('t2', 'camera', 'Dosya yükle', 'Fotoğraf, video, rapor', 'upload'),
      tile('t3', 'done', 'Kararlar', n ? `${n.open} açık` : 'Alınan kararlar', 'decisions'),
      tile('t4', 'folder', 'Arşiv', 'Tutanak ve dosyalar', 'archive')),
    isAdmin() ? row('sliders', 'Rapor ve yönetim', () => go('manage')) : null,
    isAdmin() && !jobs ? row('done', 'Onay bekleyen iş yok', () => go('review'), { cls: 'plain' }) : null,
    h('lt-foot', {}),
  ];
}
async function archivePage() {
  return [h('h1', {}, 'Arşiv'),
    row('pencil', 'Tutanaklar', () => go('minutes'), { sub: 'Toplantı tutanakları', badge: S.over?.minutes, cls: 'big' }),
    row('folder', 'Dosyalar', () => go('files'), { sub: 'Fotoğraf, video ve raporlar', cls: 'big' })];
}

/* ---------- kayıtları indirme ve silme ---------- */
// an export outlives its screen: a screen opened meanwhile shows it running, and its progress
let exporting = false, exportText = '', drawExport = () => {};
async function backupPage() {
  const admin = isAdmin(), status = h('p', { class: 'soft', role: 'status' });
  const show = (text) => { button.disabled = exporting; status.textContent = text; };
  const button = h('button', { class: 'btn main wide', onclick: async () => {
    if (exporting) return;
    exporting = true;
    const progress = (t) => drawExport(`İndiriliyor. ${t}`);
    drawExport('İndiriliyor');
    let end;
    try {
      saveFile(`emanet-kayitlar-${S.today}.html`, await buildExport({ admin, org: S.org, me: S.me, today: S.today, progress }));
      end = 'Dosya hazır. Telefonunuzun İndirilenler veya Dosyalar bölümüne bakın.';
    } catch (e) { end = `İndirilemedi: ${e.message}`; }
    exporting = false; drawExport(end);
  } }, 'Kayıtları indir');
  if (exporting) show(exportText);
  drawExport = (text) => { exportText = text; show(text); };
  return [h('h1', {}, 'Kayıtlar'),
    h('p', {}, admin ? 'Tutanaklar, kararlar, dosya listesi, hesaplar, kişiler ve kayıt defteri tek bir dosyaya yazılır.' : 'Görebildiğiniz tutanaklar, kararlar ve dosya listesi tek bir dosyaya yazılır.'),
    h('div', { class: 'note' }, h('p', {}, admin ? "Fotoğraf, video ve raporların kendisi bu dosyaya girmez. Onaylananlar kurumun Google Drive'ında Emanet klasöründedir; onay bekleyenleri tek tek açıp indirin." : 'Fotoğraf, video ve raporların kendisi bu dosyaya girmez; gerekenleri Arşiv bölümünden tek tek açıp indirin.'),
      h('p', {}, 'Dosyada kişi adları ve toplantı metinleri olabilir. Güvenli yerde saklayın.')),
    button, status,
    h('h2', {}, 'Silme'),
    h('p', {}, admin ? "Dosyaları ve tutanakları kendi ekranlarından silebilirsiniz; silinen tutanak ekrandan kalkar ama kurum kaydı silinene kadar veritabanında kalır. Kurumun bütün kayıtlarının silinmesi için uygulamayı işletene yazın; önce kayıtları indirin. Drive'daki dosyalar silinmez, onları Drive'dan siz silersiniz." : 'Kendi yüklediğiniz dosyayı açıp silebilirsiniz. Hesabınız veya adınızın geçtiği kayıtlar için kurumunuzun yöneticisine başvurun.'),
    h('a', { class: 'btn', href: '/gizlilik.html', target: '_blank' }, 'Gizlilik politikası')];
}

/* ---------- yükleme ---------- */
let queueBox;
async function uploadPage() {
  let unit = '';
  const units = isAdmin() ? picker('Birim', S.units.filter((u) => u.active).map((u) => [String(u.id), u.name]), unit, (v) => (unit = v)) : null;
  const note = h('input', { maxlength: 300, placeholder: 'Örnek: Yıl sonu programı' }), date = h('input', { type: 'date', max: S.today, value: S.today });
  const chooseUnit = () => { toast('Önce birim seçin.'); units.scrollIntoView({ block: 'center' }); units.querySelector('button')?.focus({ preventScroll: true }); };
  const source = (cls, iconName, title, sub, attrs) => {
    const input = h('input', { type: 'file', ...attrs,
      onclick: (e) => { if (units && !unit) { e.preventDefault(); chooseUnit(); } },
      onchange: () => {
        if (units && !unit) { input.value = ''; return chooseUnit(); }
        uploader.add([...input.files], { note: note.value, date: date.value || S.today, unit: unit || undefined }); input.value = ''; scrollTo(0, 0);
      } });
    return h('label', { class: `choose ${cls}` }, h('span', { class: 'bubble' }, icon(iconName)), h('span', {}, h('b', {}, title), h('small', {}, sub)), input);
  };
  queueBox = h('div', { class: 'stack' }); drawQueue();
  const details = (text) => h('details', {}, h('summary', {}, icon('pencil'), h('span', { class: 'grow' }, 'Açıklama veya tarih ekle'), icon('plus')), h('div', { class: 'stack' }, h('label', {}, 'Açıklama', note), h('label', {}, 'Faaliyet tarihi', date), h('p', { class: 'soft' }, text)));
  // Files that came from the phone's Share menu wait here until they are sent or dropped.
  const shared = (await sharedStore.list().catch(() => [])).filter((s) => !uploader.items.some((i) => i.key === s.key));
  if (shared.length) {
    return [h('h1', {}, 'Dosya yükle'), queueBox,
      h('h2', {}, `${shared.length} dosya paylaştınız`),
      h('div', { class: 'list' }, ...shared.map(({ file }) => h('div', { class: 'item' }, h('div', { class: 'body' }, h('div', { class: 'name' }, file.name), h('div', { class: 'meta' }, size(file.size)))))),
      units ? question(1, 'Hangi birim için?') : null, units, details('Gönderdiğiniz tüm dosyalara yazılır.'),
      h('button', { class: 'btn main wide', onclick: () => {
        if (units && !unit) return chooseUnit();
        uploader.add(shared.map((s) => s.file), { note: note.value, date: date.value || S.today, unit: unit || undefined }, (n) => ({ key: shared[n].key, settled: () => sharedStore.remove(shared[n].key).catch(() => {}) }));
        render();
      } }, 'Gönder'),
      h('button', { class: 'btn wide', onclick: async () => { for (const s of shared) await sharedStore.remove(s.key); toast('Vazgeçildi, dosyalar gönderilmedi.'); render(); } }, 'Vazgeç'),
      h('p', { class: 'soft center' }, 'Yönetici onaylayınca arşive girer.')];
  }
  return [h('h1', {}, 'Dosya yükle'), queueBox,
    units ? question(1, 'Hangi birim için?') : null, units,
    question(units ? 2 : null, 'Ne göndereceksiniz?'),
    source('t2', 'camera', 'Fotoğraf çek', 'Kamerayı açar', { accept: 'image/*', capture: 'environment', 'aria-label': 'Fotoğraf çek' }),
    source('t1', 'folder', 'Telefondan seç', 'Fotoğraf, video veya rapor. Birden çok seçebilirsiniz.', { multiple: true, 'aria-label': 'Telefondan seç' }),
    details('Dosyaları seçmeden önce doldurun; seçtiğiniz tüm dosyalara yazılır.'),
    h('p', { class: 'soft center' }, 'Seçince gönderim başlar. Yönetici onaylayınca arşive girer.')];
}
function drawQueue() {
  if (!queueBox) return;
  const q = uploader.items; queueBox.hidden = !q.length; if (!q.length) return queueBox.replaceChildren();
  const left = q.filter((i) => !['done', 'skipped'].includes(i.state)).length, sent = q.filter((i) => i.state === 'done').length;
  queueBox.replaceChildren(h('h2', {}, left ? `${left} dosya yükleniyor` : 'Yükleme bitti'),
    h('p', { class: 'soft' }, left ? 'Bitene kadar uygulama açık kalsın. İnternet koparsa kaldığı yerden sürer.' : 'Dosyalar yönetici onayına gönderildi.'),
    h('div', { class: 'list' }, ...q.map((i) => h('div', { class: 'item' }, h('div', { class: 'body' }, h('div', { class: 'name' }, i.file.name),
      h('div', { class: 'meta' }, i.state === 'error' ? i.error : `${size(i.file.size)}, ${{ wait: 'sırada', hash: 'hazırlanıyor', send: `%${Math.floor(i.progress * 100)}`, offline: 'internet bekleniyor', done: 'gönderildi', skipped: 'vazgeçildi' }[i.state]}`),
      ['send', 'offline'].includes(i.state) ? h('progress', { value: i.progress, max: 1, 'aria-label': i.file.name }) : null),
    i.state === 'error' ? h('button', { class: 'btn', onclick: () => uploader.retry(i) }, 'Tekrar dene') : null))),
    ...(left ? [] : [sent && !isAdmin() ? tellManager(S, `${sent} yeni dosya`) : null, h('button', { class: 'btn', onclick: () => uploader.clear() }, 'Listeyi temizle')].filter(Boolean)));
}

/* ---------- dosya listesi ---------- */
const thumb = (f) => h('span', { class: 'th' }, f.thumb ? h('img', { src: `/api/files/${f.id}/thumb`, alt: '', loading: 'lazy' }) : kind(f));
function fileRow(f, onopen, showStatus = true) {
  return h('button', { class: 'item', onclick: onopen }, thumb(f), h('div', { class: 'body' }, h('div', { class: 'name' }, f.note || f.name),
    h('div', { class: 'meta' }, [isAdmin() && f.unit, f.user, day(f.date), size(f.size)].filter(Boolean).join(', ')),
    showStatus ? h('span', { class: `tag ${f.status}` }, STATUS[f.status]) : null));
}
async function filesPage(trash = false) {
  const st = { q: '', year: '', unit: '' }; const list = h('div', { class: 'list' }), more = h('button', { class: 'btn', onclick: () => load(true) }, 'Daha fazla göster');
  let files = [], seq = 0;
  async function load(append) {
    const mine = ++seq;
    try {
      const r = await call('/files?' + new URLSearchParams({ ...st, ...(trash ? { status: 'trash' } : {}), skip: append ? files.length : 0 }));
      if (mine !== seq) return;
      files = append ? [...files, ...r.files] : r.files; more.hidden = !r.more;
      list.replaceChildren(...(files.length ? files.map((f) => fileRow(f, () => fileDialog(f, () => load()), !trash)) : [h('p', { class: 'empty' }, trash ? 'Çöp kutusu boş.' : st.q || st.year || st.unit ? 'Bu aramaya uyan dosya yok.' : 'Henüz dosya yok. İlk dosyayı ana sayfadaki "Dosya yükle" ile gönderin.')]));
    } catch (e) { toast(e.message); }
  }
  let timer; const y = +S.today.slice(0, 4);
  await load();
  if (trash) return [h('h1', {}, 'Çöp kutusu'), h('p', { class: 'soft' }, "Silinen dosyalar 30 gün içinde geri alınabilir. Sonra Drive'dan kalıcı silinir; gerekenleri süre dolmadan geri alın."), list, more];
  return [h('h1', {}, isAdmin() ? 'Dosyalar' : `${S.me.unit} dosyaları`),
    h('input', { type: 'search', placeholder: 'Ad, açıklama veya kişi ara', 'aria-label': 'Ara', oninput: (e) => { st.q = e.target.value; clearTimeout(timer); timer = setTimeout(load, 300); } }),
    h('div', { class: 'row' }, h('select', { class: 'grow', 'aria-label': 'Yıl', onchange: (e) => { st.year = e.target.value; load(); } }, h('option', { value: '' }, 'Tüm yıllar'), ...Array.from({ length: Math.max(1, y - 2024) }, (_, i) => h('option', {}, y - i))),
      isAdmin() ? h('select', { class: 'grow', 'aria-label': 'Birim', onchange: (e) => { st.unit = e.target.value; load(); } }, h('option', { value: '' }, 'Tüm birimler'), ...S.units.map((u) => h('option', { value: u.id }, u.name))) : null), list, more];
}
function preview(f) {
  const src = `/api/files/${f.id}/content`;
  if (f.status === 'rejected') return null;
  if (/^image\/(jpeg|png|gif|webp|avif)$/.test(f.mime)) return h('img', { class: 'preview', src, alt: f.note || f.name });
  if (f.mime.startsWith('video/')) return h('video', { class: 'preview', src, controls: true, playsinline: true, preload: 'metadata' });
  return null;
}
function fileDialog(f, changed) {
  const act = (label, cls, fn) => h('button', { class: `btn ${cls}`, onclick: async (e) => { e.target.disabled = true; try { if (await fn() !== false) { d.close(); changed(); } else e.target.disabled = false; } catch (err) { toast(err.message); e.target.disabled = false; } } }, label);
  const d = modal(preview(f), h('h2', {}, f.note || f.name), h('div', { class: 'facts soft' },
    f.note ? h('p', {}, f.name) : null, h('p', {}, `${f.unit}, ${day(f.date)}, ${size(f.size)}`), h('p', {}, `Yükleyen: ${f.user}, ${when(f.at)}`),
    f.decidedBy ? h('p', {}, `${f.status === 'rejected' ? 'Geri çeviren' : 'Onaylayan'}: ${f.decidedBy}, ${when(f.decidedAt)}`) : null, f.deletedBy ? h('p', {}, `Silen: ${f.deletedBy}, ${when(f.deletedAt)}`) : null,
    f.reason ? h('p', {}, `Sebep: ${f.reason}`) : null, f.replaces ? h('p', {}, 'Onaylanınca eski kopyanın yerine geçer.') : null, f.expires ? h('p', {}, `${f.status === 'deleted' ? 'Kalıcı silinme' : 'Onaylanmazsa silinir'}: ${when(f.expires)}`) : null),
  h('div', { class: 'stack' }, f.status !== 'rejected' && (f.status !== 'deleted' || !f.decidedBy) ? h('a', { class: 'btn main', href: `/api/files/${f.id}/content?download` }, 'İndir') : null,
    f.canDelete ? act('Sil', 'bad', async () => { if (!await ask('Dosya çöp kutusuna taşınsın mı? 30 gün içinde yönetici geri alabilir, sonra kalıcı silinir. Saklamak istiyorsanız önce İndir ile kopyasını alın.', 'Çöpe taşı')) return false; await call(`/files/${f.id}`, { method: 'DELETE' }); toast('Dosya çöp kutusuna taşındı.'); }) : null,
    f.status === 'deleted' && isAdmin() ? act('Geri al', 'ok', async () => { await call(`/admin/files/${f.id}/restore`, { body: {} }); toast('Dosya geri alındı.'); }) : null,
    h('button', { class: 'btn', onclick: () => d.close() }, 'Kapat')));
}

/* ---------- onay ---------- */
let approving = null;
async function approveFile(f) {
  for (let miss = 0; ;) {
    try { return await call(`/admin/files/${f.id}/approve`, { body: {} }); } catch (e) {
      if (![0, 500, 502, 503].includes(e.status) || ++miss > 5) throw e;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** miss));
    }
  }
}
async function reviewPage() {
  const files = []; for (let more = true; more;) { const r = await call('/files?status=waiting&skip=' + files.length); files.push(...r.files); more = r.more && files.length < 600; }
  const o = S.over, rows = new Map();
  const all = h('button', { class: 'btn ok wide', onclick: () => run(files.filter((f) => rows.has(f.id))) }, `Hepsini onayla (${files.length})`);
  async function run(batch) {
    if (approving) return toast('Önceki onay sürüyor.');
    approving = batch; all.disabled = true; let done = 0;
    for (const f of batch) {
      const row = rows.get(f.id); row.btns.hidden = true; row.err.textContent = "Drive'da arşive taşınıyor";
      try { await approveFile(f); done++; row.el.remove(); rows.delete(f.id); } catch (e) {
        row.btns.hidden = false; row.err.textContent = e.message; toast(e.message); if (e.code === 'google' || e.status === 507) break;
      }
    }
    approving = null; if (done) toast(`${done} dosya Drive'a kaydedildi.`); if (cur.tab === 'review') go('review');
  }
  const rowOf = (f) => {
    const err = h('div', { class: 'meta rowmsg' });
    const btns = h('div', { class: 'row actions' }, h('button', { class: 'btn ok grow', onclick: () => run([f]) }, f.status === 'transferring' ? 'Aktarımı sürdür' : 'Onayla'), f.status === 'pending' ? h('button', { class: 'btn bad grow', onclick: () => rejectDialog(f) }, 'Geri çevir') : null);
    const el = h('div', { class: 'card flush' }, fileRow(f, () => fileDialog(f, () => go('review')), f.status === 'transferring'), err, btns);
    rows.set(f.id, { el, btns, err }); return el;
  };
  const late = files.filter((f) => f.expires && f.expires - Date.now() < 7 * 86400e3).length;
  // Waiting minutes come first in the list, so the first page holds them.
  const minutes = o.minutes ? (await call('/minutes')).minutes.filter((m) => m.status === 'pending') : [];
  const jobs = files.length + o.minutes;
  return [h('h1', {}, jobs ? `${jobs} iş onayınızı bekliyor` : 'Onay bekleyen iş yok'),
    o.google ? null : h('div', { class: 'note bad' }, h('p', {}, 'Google Drive bağlı değil. Bağlanana kadar dosya yüklenemez ve onaylanamaz.'), h('button', { class: 'btn', onclick: () => go('settings') }, 'Bağlantı ayarına git')),
    o.summary.items.length ? h('div', { class: 'note' }, h('h2', {}, `Günlük özet: ${o.summary.items.length} dosya silindi`), h('ul', {}, ...o.summary.items.slice(0, 8).map((i) => h('li', {}, `${i.user} sildi: ${i.detail} (${i.unit}, ${when(i.at)})`))),
      o.summary.items.length > 8 ? h('p', { class: 'soft' }, `ve ${o.summary.items.length - 8} dosya daha`) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn dark grow', onclick: async () => { await call('/admin/summary/ack', { body: { until: o.summary.until } }); go('review'); } }, 'Gördüm'), h('button', { class: 'btn grow', onclick: () => go('trash') }, 'Çöp kutusunu aç'))) : null,
    minutes.length ? h('h2', {}, `Tutanaklar (${o.minutes})`) : null,
    minutes.length ? h('p', { class: 'soft' }, 'Açıp okuduktan sonra onaylayın.') : null,
    ...minutes.map((m) => row('pencil', `${m.unit}, ${day(m.date)}`, () => go('minute', m.id), { sub: [m.user, m.first].filter(Boolean).join(' · ') })),
    files.length ? h('h2', {}, `Dosyalar (${files.length})`) : null,
    late ? h('p', { class: 'soft' }, `${late} dosyanın süresi 7 gün içinde doluyor. Onaylanmazsa silinir; gerekiyorsa açıp indirin.`) : null,
    files.length > 1 ? all : null, files.length ? h('p', { class: 'soft' }, "Onay sürerken bu sayfa açık kalsın. Kapanırsa sonra kaldığı yerden sürdürürsünüz.") : h('p', { class: 'soft' }, 'Yeni yüklenen dosyalar ve tutanaklar burada görünür.'),
    ...files.map(rowOf)];
}
function rejectDialog(f) {
  const d = modal(h('h2', {}, 'Geri çevir'), h('p', { class: 'soft' }, 'Dosya silinir, yükleyen kişi sebebi görür. Bu işlem geri alınamaz. Gerekebilecekse önce indirin.'), h('a', { class: 'btn', href: `/api/files/${f.id}/content?download` }, 'Dosyayı indir'), form([field('Sebep (isteğe bağlı)', { name: 'reason', maxlength: 300 })], 'Geri çevir', async (v) => {
    await call(`/admin/files/${f.id}/reject`, { body: v }); d.close(); toast('Dosya geri çevrildi.'); go('review');
  }), h('button', { class: 'btn', onclick: () => d.close() }, 'Vazgeç'));
}

/* ---------- rapor ---------- */
const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
async function reportPage(year) {
  const r = await call('/admin/report?year=' + (typeof year === 'string' ? year : '')); const cur = r.now.slice(0, 4) === r.year ? +r.now.slice(5, 7) - 1 : -1;
  const silent = cur >= 0 ? r.units.filter((u) => !u.months[cur]).map((u) => u.name) : [];
  requestAnimationFrame(() => { const c = document.querySelector('th.nowm'), b = c?.closest('.scroll'); if (b) b.scrollLeft = c.offsetLeft + c.offsetWidth - b.clientWidth + 12; });
  return [h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Birim raporu'), h('select', { class: 'auto', 'aria-label': 'Yıl', onchange: async (e) => main.replaceChildren(...(await reportPage(e.target.value)).filter(Boolean)) }, ...r.years.map((y) => h('option', { selected: y === r.year }, y)))),
    cur < 0 ? null : h('div', { class: `note ${silent.length ? '' : 'good'}` }, h('p', {}, silent.length ? `Bu ay dosya göndermeyen: ${silent.join(', ')}` : 'Bu ay bütün birimler dosya göndermiş.')),
    h('div', { class: 'scroll', tabindex: 0, role: 'region', 'aria-label': 'Aylara göre dosya sayısı' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Birim'), h('th', {}, 'Toplam'), ...MONTHS.map((m, i) => h('th', { class: i === cur ? 'nowm' : '' }, m)))),
      h('tbody', {}, ...r.units.map((u) => h('tr', {}, h('th', {}, u.name), h('td', {}, h('b', {}, u.months.reduce((a, b) => a + b, 0))), ...u.months.map((n, i) => h('td', { class: (n ? '' : 'zero ') + (i === cur ? 'nowm' : '') }, cur >= 0 && i > cur ? '' : n))))))),
    h('p', { class: 'soft' }, 'Sayılar faaliyet tarihine göredir. Onay bekleyenler dahil, silinen ve geri çevrilenler hariçtir.')];
}

/* ---------- yönetim ---------- */
async function managePage() {
  return [h('h1', {}, 'Rapor ve yönetim'),
    row('pencil', 'Kurum bilgisi', () => go('org'), { sub: S.org.name || 'Cami veya dernek adı', cls: 'big' }),
    S.me.owner ? row('plus', 'Kurum davet et', inviteDialog, { sub: 'Başka cami veya dernek için bağlantı', cls: 'big' }) : null,
    S.me.owner ? row('folder', 'Kurumlar', () => go('orgs'), { sub: 'Şifre sıfırlama, durdurma', cls: 'big' }) : null,
    row('file', 'Birim raporu', () => go('report'), { sub: 'Aylara göre dosya sayısı', cls: 'big' }),
    row('user', 'Kullanıcılar', () => go('users'), { sub: 'Hesaplar ve şifreler', cls: 'big' }),
    row('sliders', 'Birimler', () => go('units'), { sub: 'Birim ekle, düzenle', cls: 'big' }),
    row('done', 'Kişiler', () => go('roster'), { sub: 'Yoklama listesi: ekle, çıkar', cls: 'big' }),
    row('eye', 'Rapor logosu', () => go('logo'), { sub: 'Toplantı raporunun logosu', cls: 'big' }),
    row('folder', 'Çöp kutusu', () => go('trash'), { sub: 'Silinen dosyaları geri alın', cls: 'big' }),
    row('calendar', 'Kayıt defteri', () => go('log'), { sub: 'Kim ne yaptı', cls: 'big' }),
    row('upload', 'Google Drive', () => go('settings'), { sub: S.over.google ? 'Bağlı' : 'Bağlı değil', cls: 'big' }),
    row('file', 'Kayıtları indir veya sil', () => go('backup'), { sub: 'Kurumun kayıtlarının kopyası', cls: 'big' })];
}
async function orgPage() {
  return [h('h1', {}, 'Kurum bilgisi'), h('p', { class: 'soft' }, 'Bu ad ana sayfada ve toplantı raporunda görünür.'),
    form([orgField(S.org.name), kindSelect(S.org.kind),
      field('Yönetim kurulunun kısa adı', { name: 'board', required: true, maxlength: 20, value: S.org.board }),
      field('Toplantıdaki dersin adı (yoksa boş bırakın)', { name: 'lesson', maxlength: 30, value: S.org.lesson })], 'Kaydet', async (v) => {
      await call('/admin/org', { body: v }); S.org = { ...S.org, name: v.org.trim(), kind: v.kind, board: v.board.trim(), lesson: v.lesson.trim() }; toast('Kaydedildi.'); go('manage');
    })];
}
async function orgsPage() {
  const { orgs } = await call('/admin/platform/orgs');
  const act = async (path, body, done) => { try { await call('/admin/platform' + path, { body }); toast(done); go('orgs'); } catch (e) { toast(e.message); } };
  const link = async (u) => {
    if (!await ask(`${u.name} için şifre sıfırlama bağlantısı oluşturulsun mu?`, 'Bağlantı oluştur')) return;
    try {
      const { token } = await call(`/admin/platform/reset/${u.id}`, { body: {} });
      showLink('Sıfırlama bağlantısı', `Yalnız ${u.name} kişisine gönderin. Bir kez kullanılır, 24 saat geçerli.`, `${location.origin}/#sifre=${token}`);
    } catch (e) { toast(e.message); }
  };
  return [h('h1', {}, 'Kurumlar'), ...orgs.map((o) => h('section', { class: 'card' },
    h('h2', {}, o.name || 'Adsız'), o.suspended ? h('span', { class: 'tag bad' }, 'Durduruldu') : null,
    ...o.admins.filter((u) => u.id !== S.me.id).map((u) => h('button', { type: 'button', class: 'btn', onclick: () => link(u) }, `${u.name}: şifre sıfırla`)),
    o.admins.some((u) => u.id === S.me.id) ? h('p', { class: 'soft' }, 'Sizin kurumunuz') : h('button', { type: 'button', class: 'btn bad', onclick: async () => {
      if (!o.suspended && !await ask(`${o.name} durdurulsun mu? Kullanıcıları giriş yapamaz ve kayıtlarını indiremez. İleride silinecekse önce yöneticisine "Kayıtları indir" demesini söyleyin.`, 'Durdur')) return;
      act(`/orgs/${o.id}/suspend`, { on: !o.suspended }, o.suspended ? 'Kurum yeniden açıldı.' : 'Kurum durduruldu.');
    } }, o.suspended ? 'Yeniden aç' : 'Durdur'),
    o.deletable ? h('button', { type: 'button', class: 'btn bad', onclick: async () => {
      if (await ask(`${o.name} ve bütün kayıtları (tutanaklar, kararlar, hesaplar, kayıt defteri) kalıcı olarak silinsin mi? Geri alınamaz. Yöneticisi kayıtları indirmediyse kaybolur; indirmesi gerekiyorsa önce kurumu yeniden açın. Drive'daki dosyalar kurumda kalır.`, 'Kalıcı olarak sil')) act(`/orgs/${o.id}/delete`, {}, 'Kurum silindi.');
    } }, 'Kurumu sil') : null))];
}
function showLink(title, help, link) {
  const d = modal(h('h2', {}, title), h('p', { class: 'soft' }, help), h('pre', { class: 'secret' }, link),
    h('button', { class: 'btn main', onclick: async () => { try { await navigator.clipboard.writeText(link); toast('Kopyalandı.'); } catch { toast('Kopyalanamadı. Bağlantıyı elle seçin.'); } } }, 'Kopyala'),
    h('button', { class: 'btn', onclick: () => d.close() }, 'Kapat'));
}
async function inviteDialog() {
  try {
    const { token } = await call('/admin/invites', { body: {} });
    showLink('Davet bağlantısı', 'Bir kurum, bir kez kullanabilir. 7 gün geçerli. Yalnız davet ettiğiniz kişiye gönderin.', `${location.origin}/#davet=${token}`);
  } catch (e) { toast(e.message); }
}

/* ---------- setup wizard of a new organisation ---------- */
const WIZARD = ['Birimler', 'Kişiler', 'Birim sorumluları', 'Google Drive'];
const rowsOf = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
async function wizardPage(arg) {
  const step = Math.min(WIZARD.length, Math.max(1, +arg || 1));
  const next = () => go('wizard', String(step + 1));
  const head = [h('p', { class: 'soft' }, `Kurulum · ${step}. adım / ${WIZARD.length}`), h('h1', {}, WIZARD[step - 1])];
  const later = h('button', { type: 'button', class: 'btn flat', onclick: () => (step < WIZARD.length ? next() : finish()) }, 'Şimdilik geç');
  async function finish() {
    try { await call('/admin/org', { body: { org: S.org.name, kind: S.org.kind, setupDone: true } }); S.org.setupDone = true; toast('Kurulum tamamlandı.'); go('home'); } catch (e) { toast(e.message); }
  }
  S.units = (await call('/me')).units;
  if (step === 1) {
    return [...head, h('p', { class: 'soft' }, S.units.length ? `Ekli birimler: ${S.units.map((u) => u.name).join(', ')}` : 'Her satıra bir birim yazın. Örnek: Eğitim'),
      form([h('label', {}, 'Birimler', h('textarea', { name: 'list', rows: 6 }))], 'Kaydet ve devam et', async (v) => {
        const clean = (s) => s.replace(/[\/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim(); // as the server stores it
        const names = rowsOf(v.list).map(clean).filter(Boolean);
        S.units = (await call('/me')).units;
        const have = new Set(S.units.map((u) => u.name));
        for (const name of names) if (!have.has(name)) { await call('/admin/units', { body: { name } }); have.add(name); }
        if (!have.size) throw new Error('En az bir birim yazın.');
        next();
      }), later];
  }
  if (step === 2) {
    const { rows } = await call('/admin/roster');
    return [...head, h('p', { class: 'soft' }, 'Toplantı yoklamasındaki kişiler. Her satıra tek kişi; görevi varsa tireden sonra yazın: Ad Soyad - Başkan'),
      form([h('label', {}, 'Kişiler', h('textarea', { name: 'list', rows: 8, value: rows.map((r) => [r.name, r.title].filter(Boolean).join(' - ')).join('\n') }))], 'Kaydet ve devam et', async (v) => {
        const people = rowsOf(v.list).map((line) => { const [name, ...title] = line.split(/\s+-\s+/); return { name, title: title.join(' - ') }; });
        await call('/admin/roster', { body: { rows: people } }); next();
      }), later];
  }
  if (step === 3) {
    const { users } = await call('/admin/users');
    const open = S.units.filter((u) => u.active);
    return [...head, h('p', { class: 'soft' }, 'Sorumluya bir hesap açılır. Geçici şifresini kendisine iletin; ilk girişte değiştirir.'),
      ...open.map((u) => {
        const has = users.filter((x) => x.unitId === u.id && x.active);
        const card = h('section', { class: 'card' }, h('h2', {}, u.name), has.length ? h('p', { class: 'soft' }, has.map((x) => `${x.name} (${x.username})`).join(', ')) : null);
        if (!has.length) card.append(form([field('Sorumlunun adı soyadı', { name: 'name', required: true }), userField()], 'Hesap aç', async (v) => {
          const p = tempPass(); await call('/admin/users', { body: { name: v.name, username: v.username, role: 'user', unit: u.id, key: await deriveKey(v.username, p) } });
          await go('wizard', '3'); showPass(v.name, v.username.trim().toLowerCase(), p);
        }));
        return card;
      }),
      h('button', { type: 'button', class: 'btn main', onclick: next }, 'Devam et')];
  }
  return [...head, h('p', { class: 'soft' }, "Kurumunuzun Google hesabını bağlayın. Uygulama yalnız kendi yüklediği dosyaları görür. Bağlamadan dosya yüklenemez."),
    S.over.google ? h('div', { class: 'note good' }, h('p', {}, `Bağlı: ${S.over.google}`)) : h('button', { class: 'btn', onclick: async () => { try { location.href = (await call('/admin/google/start', { body: {} })).url; } catch (e) { toast(e.message); } } }, "Google Drive'ı bağla"),
    h('button', { type: 'button', class: 'btn main', onclick: finish }, 'Kurulumu bitir')];
}

const tempPass = () => { const a = 'abcdefghjkmnpqrstuvwxyz23456789', b = crypto.getRandomValues(new Uint32Array(10)); return [...b].map((n) => a[n % a.length]).join(''); };
const showPass = (name, username, p) => { const t = `Emanet giriş\nAdres: ${location.origin}\nKullanıcı adı: ${username}\nGeçici şifre: ${p}`; const d = modal(h('h2', {}, `${name} için giriş bilgisi`), h('p', { class: 'soft' }, 'Bu şifre bir daha gösterilmez. İlk girişte değiştirmesi istenir.'), h('pre', { class: 'secret' }, t), h('div', { class: 'row' }, h('button', { class: 'btn main', onclick: async () => { try { await navigator.clipboard.writeText(t); toast('Kopyalandı.'); } catch { toast('Kopyalanamadı. Metni elle seçin.'); } } }, 'Kopyala'), h('button', { class: 'btn', onclick: () => d.close() }, 'Kapat'))); };
async function usersPage() {
  const { users } = await call('/admin/users');
  return [h('h1', {}, 'Kullanıcılar'), h('button', { class: 'btn main', onclick: () => userDialog() }, icon('plus'), 'Kullanıcı ekle'), h('div', { class: 'list' }, ...users.map((u) => h('button', { class: 'item', onclick: () => userDialog(u) }, h('div', { class: 'body' }, h('div', { class: 'name' }, u.name), h('div', { class: 'meta' }, [u.title, u.role === 'admin' ? 'Yönetici' : u.unit, u.username].filter(Boolean).join(', '))), u.active ? null : h('span', { class: 'tag bad' }, 'Kapalı'))))];
}
function userDialog(u) {
  const unit = h('select', { name: 'unit' }, ...S.units.filter((x) => x.active || x.id === u?.unitId).map((x) => h('option', { value: x.id, selected: x.id === u?.unitId }, x.name))), unitBox = h('label', { hidden: u?.role === 'admin' }, 'Birim', unit);
  const role = h('select', { name: 'role', onchange: () => { unitBox.hidden = role.value === 'admin'; } }, h('option', { value: 'user' }, 'Birim kullanıcısı'), h('option', { value: 'admin', selected: u?.role === 'admin' }, 'Yönetici'));
  const d = modal(h('h2', {}, u ? u.name : 'Kullanıcı ekle'), form([field('Ad soyad', { name: 'name', required: true, value: u?.name || '' }), u ? null : userField(), field('Görevi (isteğe bağlı)', { name: 'title', value: u?.title || '', placeholder: 'Örnek: Eğitim başkanı' }), h('label', {}, 'Yetki', role), unitBox].filter(Boolean), u ? 'Kaydet' : 'Hesabı oluştur', async (v) => {
    if (u) { await call('/admin/users/' + u.id, { body: v }); d.close(); toast('Kaydedildi.'); return go('users'); }
    const p = tempPass(); await call('/admin/users', { body: { ...v, key: await deriveKey(v.username, p) } }); d.close(); go('users'); showPass(v.name, v.username.trim().toLowerCase(), p);
  }), u && u.id !== S.me.id ? h('div', { class: 'stack' }, h('button', { class: 'btn', onclick: async () => {
    if (!await ask(`${u.name} için yeni şifre oluşturulsun mu? Eski şifresi çalışmaz.`, 'Yeni şifre oluştur')) return;
    try { const p = tempPass(); await call(`/admin/users/${u.id}/password`, { body: { key: await deriveKey(u.username, p) } }); d.close(); showPass(u.name, u.username, p); } catch (e) { toast(e.message); }
  } }, 'Şifreyi sıfırla'), h('button', { class: 'btn bad', onclick: async () => {
    if (u.active && !await ask(`${u.name} artık giriş yapamasın mı? Yüklediği dosyalar kalır.`, 'Hesabı kapat')) return;
    try { await call(`/admin/users/${u.id}/active`, { body: { active: !u.active } }); d.close(); go('users'); } catch (e) { toast(e.message); }
  } }, u.active ? 'Hesabı kapat' : 'Hesabı aç')) : null, h('button', { class: 'btn', onclick: () => d.close() }, 'Vazgeç'));
}
async function unitsPage() {
  S.units = (await call('/me')).units;
  const edit = (u) => { const d = modal(h('h2', {}, u ? 'Birimi düzenle' : 'Birim ekle'), form([field('Birim adı', { name: 'name', required: true, maxlength: 40, value: u?.name || '' })], 'Kaydet', async (v) => { await call('/admin/units' + (u ? '/' + u.id : ''), { body: { ...v, active: u ? !!u.active : true } }); d.close(); go('units'); }),
    u ? h('p', { class: 'soft' }, "Yeni ad, Drive'da daha önce açılmış klasörün adını değiştirmez.") : null,
    u ? h('button', { class: 'btn bad', onclick: async () => { try { await call('/admin/units/' + u.id, { body: { name: u.name, active: !u.active } }); d.close(); go('units'); } catch (e) { toast(e.message); } } }, u.active ? 'Birimi kapat' : 'Birimi aç') : null, h('button', { class: 'btn', onclick: () => d.close() }, 'Vazgeç')); };
  return [h('h1', {}, 'Birimler'), h('button', { class: 'btn main', onclick: () => edit() }, icon('plus'), 'Birim ekle'), h('div', { class: 'list' }, ...S.units.map((u) => h('button', { class: 'item', onclick: () => edit(u) }, h('div', { class: 'body name' }, u.name), u.active ? null : h('span', { class: 'tag bad' }, 'Kapalı'))))];
}
async function rosterPage() {
  const { rows } = await call('/admin/roster');
  const save = async (next) => { try { await call('/admin/roster', { body: { rows: next } }); go('roster'); return true; } catch (e) { toast(e.message); return false; } };
  const edit = (i) => {
    const r = rows[i] || { title: '', name: '' };
    const move = (by) => { const next = [...rows]; [next[i], next[i + by]] = [next[i + by], next[i]]; d.close(); save(next); };
    const d = modal(h('h2', {}, rows[i] ? 'Kişiyi düzenle' : 'Kişi ekle'), form([field('Ad soyad (tek kişi)', { name: 'name', required: true, maxlength: 80, value: r.name }), field('Görev (isteğe bağlı)', { name: 'title', maxlength: 80, value: r.title })], 'Kaydet', async (v) => {
      const next = [...rows]; next[i] = { title: v.title.trim(), name: v.name.trim() }; if (await save(next)) d.close();
    }), i > 0 && rows[i] ? h('button', { class: 'btn', onclick: () => move(-1) }, 'Yukarı taşı') : null, i < rows.length - 1 ? h('button', { class: 'btn', onclick: () => move(1) }, 'Aşağı taşı') : null,
    rows[i] ? h('button', { class: 'btn bad', onclick: async () => { if (await ask('Bu kişi listeden çıkarılsın mı?', 'Listeden çıkar')) { d.close(); save(rows.filter((_, n) => n !== i)); } } }, 'Listeden çıkar') : null,
    h('button', { class: 'btn', onclick: () => d.close() }, 'Vazgeç'));
  };
  return [h('h1', {}, 'Kişiler'), h('p', { class: 'soft' }, `${S.org.board} yoklaması ve toplantı raporu bu sırayla çıkar. Değişiklik eski tutanakları değiştirmez.`),
    h('button', { class: 'btn main', onclick: () => edit(rows.length) }, icon('plus'), 'Kişi ekle'),
    rows.length ? h('div', { class: 'list' }, ...rows.map((r, i) => h('button', { class: 'item', onclick: () => edit(i) }, h('span', { class: 'body' }, h('b', {}, r.name || 'Adı eksik'), r.title ? h('span', { class: 'meta' }, r.title) : null), h('span', { class: 'link' }, 'Değiştir'))))
      : h('p', { class: 'empty' }, 'Henüz kişi yok.')];
}
async function logoPage() {
  const has = (await fetch('/api/logo')).status === 200;
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg', onchange: async () => {
    const file = input.files[0]; input.value = '';
    if (!file) return;
    if (file.size > 300 * 1024) return toast('Logo en fazla 300 KB olabilir.');
    try { await call('/admin/logo', { body: file, raw: true }); toast('Logo kaydedildi.'); go('logo'); } catch (e) { toast(e.message); }
  } });
  return [h('h1', {}, 'Rapor logosu'), h('p', { class: 'soft' }, 'Toplantı raporunun sağ üstünde ve her sayfanın sağ altında basılır. PNG veya JPEG, en fazla 300 KB.'),
    has ? h('img', { class: 'logo-now', src: `/api/logo?${Date.now()}`, alt: 'Şimdiki logo' }) : h('p', { class: 'note' }, 'Henüz logo yok. Rapor logosuz basılır.'),
    h('label', {}, has ? 'Logoyu değiştir' : 'Logo seç', input),
    has ? h('button', { class: 'btn bad', onclick: async () => { if (!await ask('Logo kaldırılsın mı?', 'Kaldır')) return; try { await call('/admin/logo', { method: 'DELETE' }); go('logo'); } catch (e) { toast(e.message); } } }, 'Logoyu kaldır') : null];
}
async function logPage() {
  const list = h('div', { class: 'list' }), more = h('button', { class: 'btn', onclick: () => load() }, 'Daha eskileri göster'); let last = '';
  async function load() { const { log } = await call('/admin/log?before=' + last); last = log.at(-1)?.id || last; more.hidden = log.length < 80; list.append(...log.map((l) => h('div', { class: 'item' }, h('div', { class: 'body' }, h('div', {}, h('b', {}, l.user), ' ', l.action), h('div', { class: 'meta' }, [l.detail, l.unit, when(l.at)].filter(Boolean).join(', ')))))); }
  await load(); return [h('h1', {}, 'Kayıt defteri'), list, more];
}
async function settingsPage() {
  const o = S.over;
  return [h('h1', {}, 'Google Drive'), h('div', { class: `note ${o.google ? 'good' : 'bad'}` }, h('h2', {}, o.google ? 'Google Drive bağlı' : 'Google Drive bağlı değil'), o.google ? h('p', {}, o.google) : null,
    h('p', { class: 'soft' }, "Uygulama Drive'da kendi Emanet klasörünü açar ve yalnızca kendi yüklediği dosyaları görür. Drive'daki diğer dosyalara erişemez."),
    o.google ? h('p', {}, "Farklı bir Google hesabı bağlarsanız onay bekleyen dosyalar onaylanamaz; önce bekleyenleri sonuçlandırın. Drive'daki Emanet klasörünü elle silmeyin.") : null,
    h('button', { class: 'btn main', onclick: async () => {
      if (o.google && o.waiting && !await ask(`Onay bekleyen ${o.waiting} dosya var. Farklı bir Google hesabı seçerseniz bunlar onaylanamaz.`, 'Yine de devam et')) return;
      try { location.href = (await call('/admin/google/start', { body: {} })).url; } catch (e) { toast(e.message); }
    } }, o.google ? 'Yeniden bağla' : "Google Drive'ı bağla")),
  h('div', { class: 'stack' }, h('h2', {}, 'Bekleme alanı'), h('progress', { max: o.limit, value: o.used, 'aria-label': 'Bekleme alanı doluluğu' }), h('p', { class: 'soft' }, `${size(o.used)} dolu, sınır ${size(o.limit)}. Onay bekleyen dosyalar caminin Drive hesabında, Emanet / Bekleyen klasöründe durur. Dosyalar onaylanınca yer açılır.`))];
}
addEventListener('beforeunload', (e) => { if (uploader.busy() || approving || exporting) e.preventDefault(); });
navigator.serviceWorker?.register('/sw.js').catch(() => {}); // the Share menu needs it; everything else works without
start();
