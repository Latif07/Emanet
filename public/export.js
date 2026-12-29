/*
 * "Kayıtları indir": writes what this account can already see into one readable HTML file.
 * It only reads, through the same calls as the screens, so the server's permissions apply unchanged.
 */
import { call, h, day, size } from './lib.js';

const FILE_STATUS = { pending: 'Onay bekliyor', transferring: "Drive'a gidiyor", approved: "Drive'da", rejected: 'Geri çevrildi', deleted: 'Silindi' };
const MINUTE_STATUS = { pending: 'Onay bekliyor', approved: 'Onaylandı', rejected: 'Geri çevrildi' };
const STYLE = 'body{font:16px/1.45 system-ui,sans-serif;margin:16px;color:#111;background:#fff}table{border-collapse:collapse;width:100%;margin:8px 0}td,th{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top;overflow-wrap:anywhere}article{border-top:2px solid #333;margin-top:24px}p{white-space:pre-wrap;overflow-wrap:anywhere}';

/** A saved file is read later, so unlike on screen the year is always written. */
const stamp = (ms) => new Date(ms).toLocaleString('tr', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Every page of a list that is read with `skip`. A record that moved between pages is kept once. */
async function all(path, key) {
  const found = new Map();
  for (let skip = 0, more = true; more;) {
    const r = await call(`${path}${path.includes('?') ? '&' : '?'}skip=${skip}`);
    for (const x of r[key]) found.set(x.id, x);
    skip += r[key].length; more = r.more && r[key].length > 0;
  }
  return [...found.values()];
}
async function wholeLog() {
  const out = [];
  for (let before = '', more = true; more;) {
    const { log } = await call('/admin/log?before=' + before);
    out.push(...log); before = log.at(-1)?.id; more = log.length === 80;
  }
  return out;
}

const table = (heads, rows) => rows.length ? h('table', {}, h('thead', {}, h('tr', {}, ...heads.map((x) => h('th', {}, x)))),
  h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((x) => h('td', {}, String(x ?? ''))))))) : h('p', {}, 'Kayıt yok.');
const section = (title, ...content) => [h('h2', {}, title), ...content];
const part = (title, value) => value ? [h('h4', {}, title), h('p', {}, value)] : [];

const decisionTable = (list, unitOf) => table(['Karar', 'Birim', 'Sorumlu', 'Son tarih', 'Durum'],
  list.map((d) => [d.num ? `${d.num} · ${d.text}` : d.text, unitOf(d), d.owner.split('\n').join(', '), d.due && day(d.due), d.done ? 'Yapıldı' : 'Açık']));

const minuteArticle = (m, lesson) => h('article', {},
  h('h3', {}, `${m.unit}, ${day(m.date)}`),
  h('p', {}, [`Yazan: ${m.user}`, MINUTE_STATUS[m.status], m.decidedBy && m.status !== 'pending' && `${m.decidedBy}, ${stamp(m.decidedAt)}`].filter(Boolean).join(' · ')),
  ...part('Geri çevirme sebebi', m.reason),
  ...part(lesson || 'Ders', m.lesson),
  ...part('Yoklama', m.attendance.filter((r) => r.name).map((r) => `${{ y: 'Katıldı', n: 'Katılmadı' }[r.mark] || '-'}: ${r.name}${r.title ? ` (${r.title})` : ''}`).join('\n')),
  ...part(m.attendance.length ? 'Misafirler' : 'Katılanlar', m.attendees),
  ...part('Gündem', m.agenda), ...part('Notlar', m.notes),
  ...(m.decisions.length ? [h('h4', {}, 'Kararlar'), decisionTable(m.decisions, (d) => d.unitName || m.unit)] : []));

/** Returns the file's text. Any failed request throws, so that a partial copy is never saved as a whole one. */
export async function buildExport({ admin, org, me, today, progress }) {
  progress('Tutanaklar okunuyor');
  const list = await all('/minutes', 'minutes'), minutes = [];
  for (const m of list) {
    minutes.push((await call(`/minutes/${m.id}`)).minute);
    progress(`Tutanaklar okunuyor: ${minutes.length} / ${list.length}`);
  }
  progress('Kararlar ve dosya listesi okunuyor');
  const decisions = [...await all('/decisions?status=open', 'decisions'), ...await all('/decisions?status=done', 'decisions')];
  const files = await all('/files', 'files');
  if (admin) files.push(...await all('/files?status=trash', 'files'));

  const extra = [];
  if (admin) {
    progress('Hesaplar ve kayıt defteri okunuyor');
    const [{ units }, { users }, { rows }, log] = await Promise.all([call('/me'), call('/admin/users'), call('/admin/roster'), wholeLog()]);
    extra.push(
      ...section('Birimler', table(['Birim', 'Durum'], units.map((u) => [u.name, u.active ? 'Açık' : 'Kapalı']))),
      ...section('Kullanıcılar', table(['Ad soyad', 'Kullanıcı adı', 'Görev', 'Yetki', 'Birim', 'Hesap'],
        users.map((u) => [u.name, u.username, u.title, u.role === 'admin' ? 'Yönetici' : 'Birim kullanıcısı', u.unit, u.active ? 'Açık' : 'Kapalı']))),
      ...section('Kişiler', table(['Ad soyad', 'Görev'], rows.map((r) => [r.name, r.title]))),
      ...section('Kayıt defteri', table(['Zaman', 'Kim', 'Ne yaptı', 'Ayrıntı', 'Birim'], log.map((l) => [stamp(l.at), l.user, l.action, l.detail, l.unit]))));
  }

  const title = `${org.name || 'Emanet'} kayıtları, ${day(today)}`;
  const body = h('body', {},
    h('h1', {}, title),
    h('p', {}, `İndiren: ${me.name} (${me.username}). Bu dosyada kişi adları ve toplantı metinleri bulunabilir; güvenli yerde saklayın.`),
    h('p', {}, 'Fotoğraf, video ve raporların kendisi bu dosyada değildir; yalnız listesi vardır. Silinmiş tutanaklar da yoktur.'),
    ...section('Tutanaklar', ...(minutes.length ? minutes.map((m) => minuteArticle(m, org.lesson)) : [h('p', {}, 'Kayıt yok.')])),
    ...section(admin ? 'Yayınlanan kararlar' : 'Bütün yayınlanan kararlar', decisionTable(decisions, (d) => d.unit)),
    ...section('Dosyalar', table(['Dosya', 'Açıklama', 'Birim', 'Yükleyen', 'Tarih', 'Boyut', 'Durum'],
      files.map((f) => [f.name, f.note, f.unit, f.user, day(f.date), size(f.size), [FILE_STATUS[f.status], f.reason].filter(Boolean).join(': ')]))),
    ...extra);
  const head = h('head', {}, h('title', {}, title));
  return `<!doctype html>\n<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head.innerHTML}<style>${STYLE}</style></head>${body.outerHTML}</html>`;
}

export function saveFile(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/html;charset=utf-8' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}
