import { Uploader } from './upload.js';
import { call, deriveKey, h, size, when, day, toast, ask, kind } from './lib.js';
import { meetingPages } from './meetings.js';

const app = document.getElementById('app');
const S = { me: null, units: [], today: '', tab: '', arg: null, over: null, manage: 'users' };
const MEETING_TABS = ['decisions', 'minutes', 'minute', 'write'];
const STATUS = { pending: 'Onay bekliyor', transferring: "Drive'a gidiyor", approved: "Drive'da", rejected: 'Geri çevrildi', deleted: 'Silindi' };
const isAdmin = () => S.me.role === 'admin';
const uploader = new Uploader(() => S.tab === 'upload' && drawQueue());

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
  gate('İlk kurulum', 'Yönetici hesabını oluşturun. Bu ekran bir kez açılır.', form([
    field('Kurulum anahtarı', { name: 'setup', type: 'password', required: true, autocomplete: 'off' }), field('Adınız soyadınız', { name: 'name', required: true, autocomplete: 'name' }), userField(), newPass('p', 'Şifre (en az 8 karakter)'),
  ], 'Yönetici hesabını oluştur', async (v) => {
    await call('/setup', { body: { setup: v.setup, name: v.name, username: v.username, key: await deriveKey(v.username, v.p) } }); await start();
  }));
}
const passwordForm = (done) => form([field('Şu anki şifre', { name: 'old', type: 'password', required: true, autocomplete: 'current-password' }), newPass('p', 'Yeni şifre (en az 8 karakter)'), newPass('p2', 'Yeni şifre, tekrar')], 'Şifreyi değiştir', async (v) => {
  if (v.p !== v.p2) throw new Error('Yeni şifreler aynı değil.');
  await call('/password', { body: { old: await deriveKey(S.me.username, v.old), key: await deriveKey(S.me.username, v.p) } });
  toast('Şifreniz değişti.'); done();
});

const meetings = meetingPages({ S, go, modal, form, field });

/* ---------- iskelet ---------- */
async function start() {
  let r;
  try { r = await call('/me'); } catch (e) {
    if (e.status !== 401) return gate('Bağlanılamadı', e.message, h('button', { class: 'btn main', onclick: start }, 'Tekrar dene'));
    return (await call('/setup')).needed ? setupPage() : loginPage();
  }
  S.me = r.user; S.units = r.units; S.today = r.today;
  if (S.me.mustChange) return gate('Yeni şifre belirleyin', 'İlk girişte size verilen şifreyi değiştirin.', passwordForm(start));
  const g = new URLSearchParams(location.search).get('google');
  if (g) { history.replaceState(null, '', '/'); toast(g === 'ok' ? 'Google Drive bağlandı.' : g); }
  go(g ? 'manage' : isAdmin() ? 'review' : 'upload', g ? 'settings' : undefined);
}
const TABS = () => isAdmin() ? [['review', 'Onay'], ['files', 'Liste'], ['upload', 'Yükle'], ['report', 'Rapor'], ['manage', 'Yönetim']] : [['upload', 'Yükle'], ['files', 'Liste']];
let main;
async function go(tab, sub) {
  S.tab = tab; S.arg = sub || null; if (tab === 'manage' && sub) S.manage = sub;
  main = h('main', {}, h('p', { class: 'empty' }, 'Yükleniyor'));
  drawShell(); scrollTo(0, 0);
  const mine = main;
  try {
    if (isAdmin()) { S.over = await call('/admin/overview'); drawShell(); }
    const page = await { upload: uploadPage, files: () => filesPage(), review: reviewPage, report: reportPage, manage: managePage, ...meetings }[tab](S.arg);
    if (mine === main) main.replaceChildren(...page.filter(Boolean));
  } catch (e) {
    if (e.status === 401) return loginPage();
    if (mine === main) main.replaceChildren(h('div', { class: 'note bad' }, h('p', {}, e.message), h('button', { class: 'btn', onclick: () => go(tab, sub) }, 'Tekrar dene')));
  }
}
function drawShell() {
  const meeting = MEETING_TABS.includes(S.tab);
  // A minute being read or written belongs to the "Tutanaklar" sub tab
  const current = S.tab === 'minute' || S.tab === 'write' ? 'minutes' : S.tab;
  const item = (id, label, on, badge) => h('button', { onclick: () => go(id), ...(on ? { 'aria-current': 'page' } : {}) }, label, badge ? h('span', { class: 'badge' }, badge) : null);
  const sub = meeting ? [['decisions', 'Açık kararlar'], ['minutes', 'Tutanaklar', S.over?.minutes]] : TABS().map(([id, t]) => [id, t, id === 'review' && S.over?.waiting]);
  app.replaceChildren(
    h('div', { class: 'head' },
      h('header', { class: 'top' }, h('b', {}, 'Emanet'), h('span', {}, isAdmin() ? S.me.name : `${S.me.name}, ${S.me.unit}`), h('button', { onclick: accountDialog }, 'Hesap')),
      h('div', { class: 'subnav', role: 'navigation', 'aria-label': meeting ? 'Toplantı bölümleri' : 'Dosya bölümleri' }, ...sub.map(([id, t, badge]) => item(id, t, current === id, badge)))),
    main,
    h('nav', { 'aria-label': 'Bölümler' },
      item(isAdmin() ? 'review' : 'upload', 'Dosyalar', !meeting, meeting && S.over?.waiting),
      item('decisions', 'Toplantılar', meeting, !meeting && S.over?.minutes)));
}
function modal(...content) {
  const d = h('dialog', {}, h('div', { class: 'stack' }, ...content));
  d.addEventListener('close', () => d.remove()); d.addEventListener('click', (e) => e.target === d && d.close());
  document.body.append(d); d.showModal(); return d;
}
function accountDialog() {
  const d = modal(h('h2', {}, S.me.name), h('p', { class: 'soft' }, [S.me.title, S.me.unit, S.me.username].filter(Boolean).join(', ')), passwordForm(() => d.close()),
    h('button', { class: 'btn', onclick: async () => {
      if (uploader.busy() && !await ask('Yükleme sürüyor. Çıkarsanız yarım kalır.', 'Çıkış yap')) return;
      await call('/logout', { body: {} }); location.reload();
    } }, 'Çıkış yap'), h('button', { class: 'btn', onclick: () => d.close() }, 'Kapat'));
}

/* ---------- yükleme ---------- */
let queueBox;
async function uploadPage() {
  const unit = isAdmin() ? h('select', { 'aria-label': 'Birim' }, h('option', { value: '' }, 'Birim seçin'), ...S.units.filter((u) => u.active).map((u) => h('option', { value: u.id }, u.name))) : null;
  const note = h('input', { maxlength: 300, placeholder: 'Örnek: Yıl sonu programı' }), date = h('input', { type: 'date', max: S.today, value: S.today });
  const input = h('input', { type: 'file', multiple: true, onchange: () => {
    if (unit && !unit.value) { toast('Önce birim seçin.'); input.value = ''; unit.focus(); return; }
    uploader.add([...input.files], { note: note.value, date: date.value || S.today, unit: unit?.value }); input.value = '';
  } });
  queueBox = h('div', { class: 'stack' }); drawQueue();
  return [unit && h('label', {}, 'Hangi birim için', unit), h('label', { class: 'pick' }, 'Dosya seç', h('small', {}, 'Fotoğraf, video veya rapor. Birden çok seçebilirsiniz.'), input),
    h('details', {}, h('summary', { class: 'soft' }, 'Açıklama veya tarih ekle (isteğe bağlı)'), h('div', { class: 'stack', style: 'margin-top:12px' }, h('label', {}, 'Açıklama', note), h('label', {}, 'Faaliyet tarihi', date), h('p', { class: 'soft' }, 'Dosyaları seçmeden önce doldurun; seçtiğiniz tüm dosyalara yazılır.'))), queueBox];
}
function drawQueue() {
  if (!queueBox) return;
  const q = uploader.items; if (!q.length) return queueBox.replaceChildren();
  const left = q.filter((i) => !['done', 'skipped'].includes(i.state)).length;
  queueBox.replaceChildren(h('div', { class: 'row' }, h('h2', { class: 'grow' }, left ? `${left} dosya yükleniyor` : 'Yükleme bitti'), left ? null : h('button', { class: 'btn', onclick: () => uploader.clear() }, 'Listeyi temizle')),
    h('p', { class: 'soft' }, left ? 'Bitene kadar bu sayfa açık kalsın. İnternet koparsa kaldığı yerden sürer.' : 'Dosyalar yönetici onayına gönderildi.'),
    h('div', { class: 'list' }, ...q.map((i) => h('div', { class: 'item' }, h('div', { class: 'body' }, h('div', { class: 'name' }, i.file.name),
      h('div', { class: 'meta' }, i.state === 'error' ? i.error : `${size(i.file.size)}, ${{ wait: 'sırada', hash: 'hazırlanıyor', send: `%${Math.floor(i.progress * 100)}`, offline: 'internet bekleniyor', done: 'gönderildi', skipped: 'vazgeçildi' }[i.state]}`),
      ['send', 'offline'].includes(i.state) ? h('progress', { value: i.progress, max: 1, 'aria-label': i.file.name }) : null),
    i.state === 'error' ? h('button', { class: 'btn', onclick: () => uploader.retry(i) }, 'Tekrar dene') : null))));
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
      list.replaceChildren(...(files.length ? files.map((f) => fileRow(f, () => fileDialog(f, () => load()), !trash)) : [h('p', { class: 'empty' }, trash ? 'Çöp kutusu boş.' : st.q || st.year || st.unit ? 'Bu aramaya uyan dosya yok.' : 'Henüz dosya yok. İlk dosyayı Yükle bölümünden gönderin.')]));
    } catch (e) { toast(e.message); }
  }
  let timer; const y = +S.today.slice(0, 4);
  await load();
  if (trash) return [h('p', { class: 'soft' }, 'Silinen dosyalar 30 gün içinde geri alınabilir.'), list, more];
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
  const d = modal(preview(f), h('h2', { style: 'overflow-wrap:anywhere' }, f.note || f.name), h('div', { class: 'soft', style: 'overflow-wrap:anywhere' },
    f.note ? h('p', {}, f.name) : null, h('p', {}, `${f.unit}, ${day(f.date)}, ${size(f.size)}`), h('p', {}, `Yükleyen: ${f.user}, ${when(f.at)}`),
    f.decidedBy ? h('p', {}, `${f.status === 'rejected' ? 'Geri çeviren' : 'Onaylayan'}: ${f.decidedBy}, ${when(f.decidedAt)}`) : null, f.deletedBy ? h('p', {}, `Silen: ${f.deletedBy}, ${when(f.deletedAt)}`) : null,
    f.reason ? h('p', {}, `Sebep: ${f.reason}`) : null, f.replaces ? h('p', {}, 'Onaylanınca eski kopyanın yerine geçer.') : null, f.expires ? h('p', {}, `${f.status === 'deleted' ? 'Kalıcı silinme' : 'Onaylanmazsa silinir'}: ${when(f.expires)}`) : null),
  h('div', { class: 'row' }, f.status !== 'rejected' && (f.status !== 'deleted' || !f.decidedBy) ? h('a', { class: 'btn', style: 'display:inline-grid;place-items:center;text-decoration:none;color:inherit', href: `/api/files/${f.id}/content?download` }, 'İndir') : null,
    f.canDelete ? act('Sil', 'bad', async () => { if (!await ask('Dosya çöp kutusuna taşınsın mı? 30 gün içinde yönetici geri alabilir.', 'Çöpe taşı')) return false; await call(`/files/${f.id}`, { method: 'DELETE' }); toast('Dosya çöp kutusuna taşındı.'); }) : null,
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
    approving = null; if (done) toast(`${done} dosya Drive'a kaydedildi.`); if (S.tab === 'review') go('review');
  }
  const rowOf = (f) => {
    const err = h('div', { class: 'meta' });
    const btns = h('div', { class: 'row', style: 'padding:0 12px 12px' }, h('button', { class: 'btn ok grow', onclick: () => run([f]) }, f.status === 'transferring' ? 'Aktarımı sürdür' : 'Onayla'), f.status === 'pending' ? h('button', { class: 'btn bad grow', onclick: () => rejectDialog(f) }, 'Geri çevir') : null);
    const el = h('div', { style: 'border-top:1px solid var(--line)' }, fileRow(f, () => fileDialog(f, () => go('review')), f.status === 'transferring'), h('div', { style: 'padding:0 12px' }, err), btns);
    rows.set(f.id, { el, btns, err }); return el;
  };
  const late = files.filter((f) => f.expires && f.expires - Date.now() < 7 * 86400e3).length;
  return [h('h1', {}, files.length ? `${files.length} dosya onay bekliyor` : 'Onay bekleyen dosya yok'),
    o.google ? null : h('div', { class: 'note bad' }, h('p', {}, 'Google Drive bağlı değil. Bağlanana kadar dosya yüklenemez ve onaylanamaz.'), h('button', { class: 'btn', onclick: () => go('manage', 'settings') }, 'Bağlantı ayarına git')),
    o.summary.items.length ? h('div', { class: 'note' }, h('h2', {}, `Günlük özet: ${o.summary.items.length} dosya silindi`), h('ul', {}, ...o.summary.items.slice(0, 8).map((i) => h('li', {}, `${i.user} sildi: ${i.detail} (${i.unit}, ${when(i.at)})`))),
      o.summary.items.length > 8 ? h('p', { class: 'soft' }, `ve ${o.summary.items.length - 8} dosya daha`) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => { await call('/admin/summary/ack', { body: { until: o.summary.until } }); go('review'); } }, 'Gördüm'), h('button', { class: 'btn', onclick: () => go('manage', 'trash') }, 'Çöp kutusunu aç'))) : null,
    late ? h('p', { class: 'soft' }, `${late} dosyanın süresi 7 gün içinde doluyor.`) : null,
    files.length > 1 ? all : null, files.length ? h('p', { class: 'soft' }, "Onay sürerken bu sayfa açık kalsın. Kapanırsa sonra kaldığı yerden sürdürürsünüz.") : h('p', { class: 'soft' }, 'Yeni yüklenen dosyalar burada görünür.'),
    files.length ? h('div', { class: 'list' }, ...files.map(rowOf)) : null];
}
function rejectDialog(f) {
  const d = modal(h('h2', {}, 'Geri çevir'), h('p', { class: 'soft' }, 'Dosya silinir, yükleyen kişi sebebi görür. Bu işlem geri alınamaz.'), form([field('Sebep (isteğe bağlı)', { name: 'reason', maxlength: 300 })], 'Geri çevir', async (v) => {
    await call(`/admin/files/${f.id}/reject`, { body: v }); d.close(); toast('Dosya geri çevrildi.'); go('review');
  }), h('button', { class: 'btn', onclick: () => d.close() }, 'Vazgeç'));
}

/* ---------- rapor ---------- */
const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
async function reportPage(year) {
  const r = await call('/admin/report?year=' + (typeof year === 'string' ? year : '')); const cur = r.now.slice(0, 4) === r.year ? +r.now.slice(5, 7) - 1 : -1;
  const silent = cur >= 0 ? r.units.filter((u) => !u.months[cur]).map((u) => u.name) : [];
  requestAnimationFrame(() => { const c = document.querySelector('th.nowm'), b = c?.closest('.scroll'); if (b) b.scrollLeft = c.offsetLeft + c.offsetWidth - b.clientWidth + 12; });
  return [h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Birim raporu'), h('select', { style: 'width:auto', 'aria-label': 'Yıl', onchange: async (e) => main.replaceChildren(...(await reportPage(e.target.value)).filter(Boolean)) }, ...r.years.map((y) => h('option', { selected: y === r.year }, y)))),
    cur < 0 ? null : h('div', { class: 'note', style: silent.length ? '' : 'background:var(--teal-soft)' }, h('p', {}, silent.length ? `Bu ay dosya göndermeyen: ${silent.join(', ')}` : 'Bu ay bütün birimler dosya göndermiş.')),
    h('div', { class: 'scroll', tabindex: 0, role: 'region', 'aria-label': 'Aylara göre dosya sayısı' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Birim'), h('th', {}, 'Toplam'), ...MONTHS.map((m, i) => h('th', { class: i === cur ? 'nowm' : '' }, m)))),
      h('tbody', {}, ...r.units.map((u) => h('tr', {}, h('th', {}, u.name), h('td', {}, h('b', {}, u.months.reduce((a, b) => a + b, 0))), ...u.months.map((n, i) => h('td', { class: (n ? '' : 'zero ') + (i === cur ? 'nowm' : '') }, cur >= 0 && i > cur ? '' : n))))))),
    h('p', { class: 'soft' }, 'Sayılar faaliyet tarihine göredir. Onay bekleyenler dahil, silinen ve geri çevrilenler hariçtir.')];
}

/* ---------- yönetim ---------- */
async function managePage() {
  const tabs = h('div', { class: 'tabs' }, ...[['users', 'Kullanıcılar'], ['units', 'Birimler'], ['trash', 'Çöp kutusu'], ['log', 'Kayıt defteri'], ['settings', 'Google Drive']].map(([id, t]) => h('button', { 'aria-pressed': S.manage === id, onclick: () => go('manage', id) }, t)));
  return [h('h1', {}, 'Yönetim'), tabs, ...await { users: usersPage, units: unitsPage, trash: () => filesPage(true), log: logPage, settings: settingsPage }[S.manage]()];
}
const tempPass = () => { const a = 'abcdefghjkmnpqrstuvwxyz23456789', b = crypto.getRandomValues(new Uint32Array(10)); return [...b].map((n) => a[n % a.length]).join(''); };
const showPass = (name, username, p) => { const t = `Emanet giriş\nAdres: ${location.origin}\nKullanıcı adı: ${username}\nGeçici şifre: ${p}`; const d = modal(h('h2', {}, `${name} için giriş bilgisi`), h('p', { class: 'soft' }, 'Bu şifre bir daha gösterilmez. İlk girişte değiştirmesi istenir.'), h('pre', { style: 'white-space:pre-wrap;margin:0;font-size:16px;user-select:all;overflow-wrap:anywhere' }, t), h('div', { class: 'row' }, h('button', { class: 'btn main', onclick: async () => { try { await navigator.clipboard.writeText(t); toast('Kopyalandı.'); } catch { toast('Kopyalanamadı. Metni elle seçin.'); } } }, 'Kopyala'), h('button', { class: 'btn', onclick: () => d.close() }, 'Kapat'))); };
async function usersPage() {
  const { users } = await call('/admin/users');
  return [h('button', { class: 'btn main', onclick: () => userDialog() }, 'Kullanıcı ekle'), h('div', { class: 'list' }, ...users.map((u) => h('button', { class: 'item', onclick: () => userDialog(u) }, h('div', { class: 'body' }, h('div', { class: 'name' }, u.name), h('div', { class: 'meta' }, [u.title, u.role === 'admin' ? 'Yönetici' : u.unit, u.username].filter(Boolean).join(', '))), u.active ? null : h('span', { class: 'tag bad' }, 'Kapalı'))))];
}
function userDialog(u) {
  const unit = h('select', { name: 'unit' }, ...S.units.filter((x) => x.active || x.id === u?.unitId).map((x) => h('option', { value: x.id, selected: x.id === u?.unitId }, x.name))), unitBox = h('label', { hidden: u?.role === 'admin' }, 'Birim', unit);
  const role = h('select', { name: 'role', onchange: () => { unitBox.hidden = role.value === 'admin'; unitBox.style.display = unitBox.hidden ? 'none' : ''; } }, h('option', { value: 'user' }, 'Birim kullanıcısı'), h('option', { value: 'admin', selected: u?.role === 'admin' }, 'Yönetici')); if (unitBox.hidden) unitBox.style.display = 'none';
  const d = modal(h('h2', {}, u ? u.name : 'Kullanıcı ekle'), form([field('Ad soyad', { name: 'name', required: true, value: u?.name || '' }), u ? null : userField(), field('Görevi (isteğe bağlı)', { name: 'title', value: u?.title || '', placeholder: 'Örnek: Eğitim başkanı' }), h('label', {}, 'Yetki', role), unitBox].filter(Boolean), u ? 'Kaydet' : 'Hesabı oluştur', async (v) => {
    if (u) { await call('/admin/users/' + u.id, { body: v }); d.close(); toast('Kaydedildi.'); return go('manage'); }
    const p = tempPass(); await call('/admin/users', { body: { ...v, key: await deriveKey(v.username, p) } }); d.close(); go('manage'); showPass(v.name, v.username.trim().toLowerCase(), p);
  }), u && u.id !== S.me.id ? h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => {
    if (!await ask(`${u.name} için yeni şifre oluşturulsun mu? Eski şifresi çalışmaz.`, 'Yeni şifre oluştur')) return;
    try { const p = tempPass(); await call(`/admin/users/${u.id}/password`, { body: { key: await deriveKey(u.username, p) } }); d.close(); showPass(u.name, u.username, p); } catch (e) { toast(e.message); }
  } }, 'Şifreyi sıfırla'), h('button', { class: 'btn bad', onclick: async () => {
    if (u.active && !await ask(`${u.name} artık giriş yapamasın mı? Yüklediği dosyalar kalır.`, 'Hesabı kapat')) return;
    try { await call(`/admin/users/${u.id}/active`, { body: { active: !u.active } }); d.close(); go('manage'); } catch (e) { toast(e.message); }
  } }, u.active ? 'Hesabı kapat' : 'Hesabı aç')) : null, h('button', { class: 'btn', onclick: () => d.close() }, 'Vazgeç'));
}
async function unitsPage() {
  S.units = (await call('/me')).units;
  const edit = (u) => { const d = modal(h('h2', {}, u ? 'Birimi düzenle' : 'Birim ekle'), form([field('Birim adı', { name: 'name', required: true, maxlength: 40, value: u?.name || '' })], 'Kaydet', async (v) => { await call('/admin/units' + (u ? '/' + u.id : ''), { body: { ...v, active: u ? !!u.active : true } }); d.close(); go('manage'); }),
    u ? h('p', { class: 'soft' }, "Yeni ad, Drive'da daha önce açılmış klasörün adını değiştirmez.") : null,
    u ? h('button', { class: 'btn bad', onclick: async () => { try { await call('/admin/units/' + u.id, { body: { name: u.name, active: !u.active } }); d.close(); go('manage'); } catch (e) { toast(e.message); } } }, u.active ? 'Birimi kapat' : 'Birimi aç') : null, h('button', { class: 'btn', onclick: () => d.close() }, 'Vazgeç')); };
  return [h('button', { class: 'btn main', onclick: () => edit() }, 'Birim ekle'), h('div', { class: 'list' }, ...S.units.map((u) => h('button', { class: 'item', onclick: () => edit(u) }, h('div', { class: 'body name' }, u.name), u.active ? null : h('span', { class: 'tag bad' }, 'Kapalı'))))];
}
async function logPage() {
  const list = h('div', { class: 'list' }), more = h('button', { class: 'btn', onclick: () => load() }, 'Daha eskileri göster'); let last = '';
  async function load() { const { log } = await call('/admin/log?before=' + last); last = log.at(-1)?.id || last; more.hidden = log.length < 80; list.append(...log.map((l) => h('div', { class: 'item' }, h('div', { class: 'body' }, h('div', {}, h('b', {}, l.user), ' ', l.action), h('div', { class: 'meta' }, [l.detail, l.unit, when(l.at)].filter(Boolean).join(', ')))))); }
  await load(); return [list, more];
}
async function settingsPage() {
  const o = S.over;
  return [h('div', { class: o.google ? 'note' : 'note bad', style: o.google ? 'background:var(--teal-soft)' : '' }, h('h2', {}, o.google ? 'Google Drive bağlı' : 'Google Drive bağlı değil'), o.google ? h('p', {}, o.google) : null,
    h('p', { class: 'soft' }, "Uygulama Drive'da kendi Emanet klasörünü açar ve yalnızca kendi yüklediği dosyaları görür. Drive'daki diğer dosyalara erişemez."),
    h('button', { class: 'btn', onclick: async () => { try { location.href = (await call('/admin/google/start', { body: {} })).url; } catch (e) { toast(e.message); } } }, o.google ? 'Yeniden bağla' : "Google Drive'ı bağla")),
  h('div', { class: 'stack' }, h('h2', {}, 'Bekleme alanı'), h('progress', { max: o.limit, value: o.used, 'aria-label': 'Bekleme alanı doluluğu' }), h('p', { class: 'soft' }, `${size(o.used)} dolu, sınır ${size(o.limit)}. Onay bekleyen dosyalar caminin Drive hesabında, Emanet / Bekleyen klasöründe durur. Dosyalar onaylanınca yer açılır.`))];
}
addEventListener('beforeunload', (e) => { if (uploader.busy() || approving) e.preventDefault(); });
start();
