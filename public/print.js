/* The printed / PDF report of a minute, laid out like the branch's own report (styles: "@media print"). */
import { h } from './lib.js';

const shortDay = (s) => s.split('-').reverse().join('.');
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const MARK = { y: '✓', n: '-', '': '' };
const cell = (cls, ...kids) => h('td', { class: cls }, ...kids);
const logo = (cls) => h('img', { class: cls, src: '/api/logo', alt: '', onerror: (e) => e.target.remove() });
// fixed table layout takes the column widths from here, not from the heading that spans them
const cols = (...names) => h('colgroup', {}, ...names.map((c) => h('col', { class: `c-${c}` })));
/** A table with the green band as its heading. */
const banded = (cls, titles, rows) => h('table', { class: cls }, cols('no', 'body', 'who'),
  h('thead', {}, h('tr', {}, h('th', { colspan: 3 }, h('div', { class: 'band' }, ...titles.map((t) => h('span', {}, t)))))),
  h('tbody', {}, ...rows));
/** "Başlık: açıklama": the heading before the first colon is bold (10:30 is not a heading). */
function decisionText(t) {
  const x = /^([^:\n]{1,100}):(?!\d)/.exec(t);
  return x ? [h('b', {}, x[0]), t.slice(x[0].length)] : [t];
}

export function printView(m, status, org) {
  const guests = lines(m.attendees);
  const attendance = m.board
    ? [...m.attendance.filter((r) => r.name).map((r) => [r.name, r.title, MARK[r.mark]]), ...guests.map((g) => [g, m.attendance.length ? 'Misafir' : '', '✓'])]
    : guests.map((g) => [g]);
  const agenda = lines(m.agenda), notes = lines(m.notes);
  while (notes.length < 3) notes.push('');
  const top = h('div', { class: 'top' }, logo('toplogo'));
  const head = h('div', { class: 'head' },
    h('div', { class: 'facts' }, org.name ? h('p', {}, h('b', {}, org.name)) : null, h('p', {}, 'Tarih: ', h('b', {}, shortDay(m.date))),
      m.board && m.lesson ? h('p', {}, `${org.lesson || 'Ders'}: ${m.lesson}`) : null,
      m.status === 'approved' ? null : h('p', { class: 'draft' }, `ONAYLANMAMIŞ (${status})`)),
    h('h1', {}, `${m.board ? org.board.toLocaleUpperCase('tr') : m.unit.toLocaleUpperCase('tr')} TOPLANTI RAPORU`));
  const people = h('table', { class: `att ${m.board ? '' : 'plain'}` }, m.board ? cols('no', 'name', 'post', 'tick') : cols('no', 'name'), h('tbody', {}, ...(attendance.length ? attendance : [['']]).map(([name, title, mark], i) =>
    h('tr', {}, cell('no', String(i + 1)), cell('name', name), m.board ? cell('post', title || '') : null, m.board ? cell('tick', mark || '') : null))));

  const item = (i, text, right) => h('tr', {}, cell('no', String(i + 1)), cell('body', ...text), cell('who', right || ''));
  const section = h('tr', { class: 'section' }, cell('no'), cell('body', 'Geçen Haftanın Değerlendirmesi'), cell('who'));
  const topics = banded('agenda', ['NO', 'GÜNDEM'], [
    ...(m.board ? [section] : []),
    ...(agenda.length ? agenda : ['']).map((t, i) => item(i, [t])),
    h('tr', { class: 'blank' }, cell('no'), cell('body'), cell('who')),
  ]);
  const decided = banded('karar', ['KARAR'], (m.decisions.length ? m.decisions : [{ text: '', owner: '' }])
    .map((d, i) => item(i, decisionText(d.num ? `${d.num} · ${d.text}` : d.text), [d.unitName, ...lines(d.owner)].filter(Boolean).join('\n'))));
  const info = banded('info', ['NO', 'BİLGİLENDİRME'], notes.map((t, i) => item(i, [t])));

  const body = h('td', {}, top, head, people, h('div', { class: m.board ? 'newpage' : '' }, topics), decided, info);
  // the foot is repeated on every page: it keeps the text clear of the logo there
  const foot = h('tfoot', {}, h('tr', {}, h('td', {}, h('div', { class: 'foot-space' }))));
  return h('div', { class: 'print' }, h('table', { class: 'sheet' }, foot, h('tbody', {}, h('tr', {}, body))), logo('footlogo'));
}

export async function printMinute(m, org) {
  // a logo still loading would be missing from the page
  await Promise.all([...document.querySelectorAll('.print img')].map((i) => i.decode().catch(() => {})));
  const title = document.title; // browsers suggest the page title as the PDF file name
  document.title = `${m.board ? org.board : m.unit} Toplantı Raporu ${shortDay(m.date)}`;
  addEventListener('afterprint', () => { document.title = title; }, { once: true });
  window.print();
}
