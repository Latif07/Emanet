/* "Toplantılar": open decisions, minutes, writing, approval and printing. The server decides who may do what. */
import { call, h, day, when, toast, ask, choose } from './lib.js';

const STATUS = { pending: 'Onay bekliyor', approved: 'Onaylandı', rejected: 'Geri çevrildi' };
const statusTag = (s) => h('span', { class: `tag ${s}` }, STATUS[s]);
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const shortDay = (s) => s.split('-').reverse().join('.');

export function meetingPages({ S, go, modal, form, field }) {
  const isAdmin = () => S.me.role === 'admin';
  const writeButton = () => h('button', { class: 'btn main wide', onclick: () => go('write') }, 'Tutanak yaz');

  /* ---------- decisions ---------- */
  function decisionCard(d, reload) {
    const late = !d.done && d.due && d.due < S.today;
    return h('article', { class: 'card' },
      h('p', { class: 'text' }, d.text),
      h('div', { class: 'meta' }, [d.unit, d.owner && `Sorumlu: ${d.owner}`, `Toplantı: ${shortDay(d.date)}`].filter(Boolean).join(' · ')),
      d.due ? h('div', { class: `meta ${late ? 'late' : ''}` }, `Son tarih: ${day(d.due)}${late ? ' (gecikti)' : ''}`) : null,
      h('span', { class: `tag ${d.done ? 'approved' : 'pending'}` }, d.done ? 'Yapıldı' : 'Açık'),
      d.canMark ? h('div', { class: 'row' }, markButton(d, reload), d.minute ? h('button', { class: 'btn', onclick: () => go('minute', d.minute) }, 'Tutanağı aç') : null) : null);
  }
  const markButton = (d, reload) => h('button', { class: `btn ${d.done ? '' : 'ok'}`, onclick: async (e) => {
    e.target.disabled = true;
    try { await call(`/decisions/${d.id}`, { body: { done: !d.done } }); toast(d.done ? 'Karar yeniden açıldı.' : 'Karar yapıldı olarak işaretlendi.'); await reload(); } catch (err) { toast(err.message); e.target.disabled = false; }
  } }, d.done ? 'Yeniden aç' : 'Yapıldı');

  async function decisions() {
    const st = { q: '', status: 'open' };
    let items = [], seq = 0, timer;
    const list = h('div', { class: 'stack' }), more = h('button', { class: 'btn', onclick: () => load(true) }, 'Daha fazla göster');
    const title = h('h1', {}, 'Açık kararlar');
    async function load(append) {
      const mine = ++seq;
      try {
        const r = await call('/decisions?' + new URLSearchParams({ ...st, skip: append ? items.length : 0 }));
        if (mine !== seq) return;
        items = append ? [...items, ...r.decisions] : r.decisions; more.hidden = !r.more;
        list.replaceChildren(...(items.length ? items.map((d) => decisionCard(d, () => load()))
          : [h('p', { class: 'empty' }, st.q ? 'Bu aramaya uyan karar yok.' : st.status === 'done' ? 'Yapılan karar yok.' : 'Açık karar yok. Onaylanan tutanakların kararları burada görünür.')]));
      } catch (e) { toast(e.message); }
    }
    const tabs = [['open', 'Açık'], ['done', 'Yapılan']].map(([v, l]) => h('button', { 'aria-pressed': v === 'open', onclick: (e) => {
      st.status = v; title.textContent = v === 'open' ? 'Açık kararlar' : 'Yapılan kararlar';
      for (const b of tabs) b.setAttribute('aria-pressed', String(b === e.target));
      load();
    } }, l));
    await load();
    return [title, writeButton(),
      h('input', { type: 'search', placeholder: 'Karar, sorumlu veya birim ara', 'aria-label': 'Kararlarda ara', oninput: (e) => { st.q = e.target.value; clearTimeout(timer); timer = setTimeout(load, 300); } }),
      h('div', { class: 'tabs' }, ...tabs), list, more];
  }

  /* ---------- minute list ---------- */
  const draftKey = (id) => `emanet.minute.${S.me.id}.${id || 'new'}`;
  const loadDraft = (id) => { try { return JSON.parse(localStorage.getItem(draftKey(id))); } catch { return null; } };
  const dropDraft = (id) => { try { localStorage.removeItem(draftKey(id)); } catch { /* storage blocked */ } };

  async function minutes() {
    let items = [];
    const list = h('div', { class: 'list' }), more = h('button', { class: 'btn', onclick: () => load() }, 'Daha fazla göster');
    async function load() {
      const r = await call('/minutes?skip=' + items.length);
      items = [...items, ...r.minutes]; more.hidden = !r.more;
      list.replaceChildren(...(items.length ? items.map((m) => h('button', { class: 'item', onclick: () => go('minute', m.id) },
        h('div', { class: 'body' }, h('div', { class: 'name' }, `${day(m.date)}`), h('div', { class: 'meta' }, [m.unit, m.user].join(' · ')),
          m.first ? h('div', { class: 'meta' }, m.first) : null, statusTag(m.status))))
        : [h('p', { class: 'empty' }, 'Henüz tutanak yok.')]));
    }
    await load();
    const waiting = isAdmin() ? S.over?.minutes : 0;
    return [h('h1', {}, isAdmin() ? 'Tutanaklar' : `${S.me.unit} tutanakları`), writeButton(),
      loadDraft() ? h('p', { class: 'soft' }, 'Gönderilmemiş bir taslağınız var. "Tutanak yaz" ile devam edin.') : null,
      waiting ? h('p', { class: 'soft' }, `${waiting} tutanak onayınızı bekliyor. Açıp okuduktan sonra onaylayın.`) : null,
      list, more];
  }

  /* ---------- one minute ---------- */
  async function minute(id) {
    const { minute: m } = await call(`/minutes/${id}`);
    const again = () => go('minute', id);
    const section = (title, content) => content ? h('section', { class: 'card' }, h('h2', {}, title), h('p', { class: 'text' }, content)) : null;
    return [
      h('h1', {}, `${m.unit} toplantısı`),
      h('div', { class: 'row' }, h('span', { class: 'soft grow' }, `${day(m.date)} · Yazan: ${m.user}`), statusTag(m.status)),
      m.decidedBy && m.status !== 'pending' ? h('p', { class: 'soft' }, `${m.status === 'approved' ? 'Onaylayan' : 'Geri çeviren'}: ${m.decidedBy}, ${when(m.decidedAt)}`) : null,
      m.reason ? h('div', { class: 'note bad' }, h('h2', {}, 'Geri çevirme sebebi'), h('p', { class: 'text' }, m.reason)) : null,
      m.status === 'pending' && !m.canDecide ? h('div', { class: 'note' }, h('p', {}, 'Yönetici onaylayınca yayınlanır.')) : null,
      m.canDecide ? h('div', { class: 'row' }, h('button', { class: 'btn ok grow', onclick: async (e) => {
        e.target.disabled = true;
        try { await call(`/admin/minutes/${id}/approve`, { body: { rev: m.rev } }); toast('Tutanak onaylandı.'); } catch (err) { toast(err.message); }
        again();
      } }, 'Onayla'), h('button', { class: 'btn bad grow', onclick: () => rejectDialog(m, again) }, 'Geri çevir')) : null,
      section('Katılanlar', m.attendees), section('Gündem', m.agenda), section('Notlar', m.notes),
      m.decisions.length ? h('h2', {}, 'Kararlar') : null,
      ...m.decisions.map((d) => h('article', { class: 'card' }, h('p', { class: 'text' }, d.text),
        h('div', { class: 'meta' }, [d.owner && `Sorumlu: ${d.owner}`, d.due && `Son tarih: ${day(d.due)}`].filter(Boolean).join(' · ')),
        h('span', { class: `tag ${d.done ? 'approved' : 'pending'}` }, d.done ? 'Yapıldı' : 'Açık'),
        m.canMark ? markButton(d, again) : null)),
      m.canEdit ? h('button', { class: `btn ${m.status === 'rejected' ? 'main' : ''}`, onclick: () => go('write', id) }, m.status === 'rejected' ? 'Düzelt ve yeniden gönder' : 'Düzenle') : null,
      h('button', { class: 'btn', onclick: () => print(m) }, 'PDF / Yazdır'),
      isAdmin() ? h('button', { class: 'btn bad', onclick: async () => {
        const yes = await choose('Tutanak silinsin mi?', 'Tutanak ve kararları kimse göremez.', [[true, 'Sil', 'bad'], [false, 'Vazgeç']]);
        if (!yes) return;
        try { await call(`/admin/minutes/${id}/delete`, { body: { rev: m.rev } }); dropDraft(id); toast('Tutanak silindi.'); go('minutes'); } catch (err) { toast(err.message); again(); }
      } }, 'Tutanağı sil') : null,
      printView(m),
    ];
  }
  function rejectDialog(m, done) {
    const d = modal(h('h2', {}, 'Tutanağı geri çevir'), h('p', { class: 'soft' }, 'Yazan kişi sebebi görür, düzeltip yeniden gönderebilir.'),
      form([field('Sebep', { name: 'reason', maxlength: 300, required: true })], 'Geri çevir', async (v) => {
        await call(`/admin/minutes/${m.id}/reject`, { body: { rev: m.rev, reason: v.reason } }); d.close(); toast('Tutanak geri çevrildi.'); done();
      }), h('button', { class: 'btn', onclick: () => d.close() }, 'Vazgeç'));
  }

  /* ---------- print / PDF (the browser's own print dialog saves as PDF) ---------- */
  function printView(m) {
    const table = (label, rows, who) => h('table', {}, h('thead', {}, h('tr', {}, h('th', { class: 'no' }, 'NO'), h('th', {}, label), who ? h('th', { class: 'who' }, 'SORUMLU') : null)),
      h('tbody', {}, ...(rows.length ? rows : [['']]).map(([t, w], i) => h('tr', {}, h('td', { class: 'no' }, String(i + 1)), h('td', {}, t), who ? h('td', { class: 'who' }, w || '') : null))));
    return h('div', { class: 'print' },
      h('h1', {}, `${m.unit.toLocaleUpperCase('tr')} TOPLANTI RAPORU`),
      h('p', { class: 'facts' }, `Tarih: ${shortDay(m.date)} · Yazan: ${m.user} · ${m.status === 'approved' ? `Onaylayan: ${m.decidedBy}` : `ONAYLANMAMIŞ (${STATUS[m.status]})`}`),
      table('KATILANLAR', lines(m.attendees).map((x) => [x])),
      table('GÜNDEM', lines(m.agenda).map((x) => [x])),
      table('KARAR', m.decisions.map((d) => [d.text, [d.owner, d.due && `Son: ${shortDay(d.due)}`, d.done && 'Yapıldı'].filter(Boolean).join('\n')]), true),
      table('BİLGİLENDİRME', lines(m.notes).map((x) => [x])));
  }
  function print(m) {
    const title = document.title; // browsers suggest the page title as the PDF file name
    document.title = `Toplanti-${m.date}-${m.unit}`;
    addEventListener('afterprint', () => { document.title = title; }, { once: true });
    window.print();
  }

  /* ---------- write / edit ---------- */
  async function write(id) {
    const server = id ? (await call(`/minutes/${id}`)).minute : null;
    const blank = () => server
      ? { rev: server.rev, unit: server.unitId, date: server.date, attendees: server.attendees, agenda: server.agenda, notes: server.notes, decisions: server.decisions.map((d) => ({ ...d })) }
      : { id: crypto.randomUUID(), unit: isAdmin() ? '' : S.me.unitId, date: S.today, attendees: '', agenda: '', notes: '', decisions: [] };
    let draft = loadDraft(id);
    if (draft && server && draft.rev !== server.rev) {
      // closing the dialog (Escape, back button) must not count as "throw my draft away": ask again
      let keep = null;
      while (keep === null || keep === undefined) keep = await choose('Tutanak sunucuda değişmiş', 'Bu telefonda eski halinden bir taslak var.', [[false, 'Güncel halini aç', 'main'], [true, 'Taslağımı kullan']]);
      if (keep) {
        draft.rev = server.rev;
        // a decision marked done in the meantime stays marked
        for (const d of draft.decisions) d.done = server.decisions.find((x) => x.id === d.id)?.done ?? d.done;
      } else { draft = null; dropDraft(id); }
    }
    draft ||= blank();
    if (!isAdmin()) draft.unit = server?.unitId ?? S.me.unitId; // the account may have moved since the draft was started
    let warned = false, sent = false;
    const save = () => {
      if (sent) return;
      try { localStorage.setItem(draftKey(id), JSON.stringify(draft)); } catch { if (!warned) { warned = true; toast('Taslak bu telefonda saklanamıyor. Sayfayı kapatmayın.'); } }
    };
    const bind = (obj, key, el) => { el.addEventListener('input', () => { obj[key] = el.value; save(); }); return el; };
    const area = (key, max, rows, placeholder) => bind(draft, key, h('textarea', { maxlength: max, rows, placeholder, value: draft[key] }));

    const unit = isAdmin() ? h('select', { required: true }, h('option', { value: '' }, 'Birim seçin'),
      ...S.units.filter((u) => u.active || u.id === server?.unitId).map((u) => h('option', { value: u.id, selected: u.id === +draft.unit }, u.name))) : null;
    if (unit) bind(draft, 'unit', unit);

    const box = h('div', { class: 'stack' });
    function drawDecisions(focus) {
      box.replaceChildren(...draft.decisions.map((d, i) => {
        const done = h('select', {}, h('option', { value: '' }, 'Açık'), h('option', { value: '1', selected: d.done }, 'Yapıldı'));
        done.addEventListener('change', () => { d.done = !!done.value; save(); });
        return h('div', { class: 'card', role: 'group', 'aria-label': `${i + 1}. karar` },
          h('label', {}, `${i + 1}. karar`, bind(d, 'text', h('textarea', { maxlength: 1000, rows: 2, value: d.text }))),
          h('label', {}, 'Sorumlu', bind(d, 'owner', h('input', { maxlength: 80, value: d.owner }))),
          h('div', { class: 'row' }, h('label', { class: 'grow' }, 'Son tarih', bind(d, 'due', h('input', { type: 'date', value: d.due }))), h('label', { class: 'grow' }, 'Durum', done)),
          h('button', { type: 'button', class: 'btn bad', onclick: async () => {
            if (d.text && !await ask('Bu karar silinsin mi?', 'Kararı sil')) return;
            draft.decisions.splice(draft.decisions.indexOf(d), 1); save(); drawDecisions();
          } }, 'Kararı sil'));
      }));
      if (focus) box.lastElementChild?.querySelector('textarea').focus();
    }
    drawDecisions();

    const approved = server?.status === 'approved';
    const submit = h('button', { class: 'btn main wide' }, approved ? 'Kaydet' : 'Onaya gönder');
    const self = h('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault(); submit.disabled = true;
      try {
        const r = await call(id ? `/minutes/${id}` : '/minutes', { body: draft });
        sent = true; dropDraft(id); toast(approved ? 'Kaydedildi.' : 'Tutanak onaya gönderildi.'); go('minute', r.id);
      } catch (err) {
        submit.disabled = false;
        if (err.status === 401) return toast('Oturumunuz kapanmış. Taslak saklandı; sayfayı yenileyip tekrar giriş yapın.');
        toast(err.message);
        if (err.code === 'stale') return go('write', id); // offers the current text or the draft
        if (err.code === 'exists') { // sent before, but the answer got lost: carry what is on the phone over to that minute
          const minute = draft.id;
          try { localStorage.setItem(draftKey(minute), JSON.stringify({ ...draft, rev: '' })); } catch { return; }
          sent = true; dropDraft(); go('write', minute);
        }
      }
    } },
    unit ? h('label', {}, 'Birim', unit) : h('p', { class: 'soft' }, `Birim: ${server?.unit || S.me.unit}`),
    h('label', {}, 'Toplantı tarihi', bind(draft, 'date', h('input', { type: 'date', required: true, max: S.today, value: draft.date }))),
    h('label', {}, 'Katılanlar (her satıra bir kişi)', area('attendees', 3000, 4)),
    h('label', {}, 'Gündem (her satıra bir madde)', area('agenda', 5000, 4)),
    h('label', {}, 'Notlar', area('notes', 10000, 5)),
    h('h2', {}, 'Kararlar'),
    h('p', { class: 'soft' }, 'Onaylanınca karar metni, sorumlu, son tarih ve birim bütün hesaplarda görünür. Gizli bilgiyi karara değil notlara yazın.'),
    box,
    h('button', { type: 'button', class: 'btn', onclick: () => { if (draft.decisions.length >= 50) return toast('En fazla 50 karar.'); draft.decisions.push({ text: '', owner: '', due: '', done: false }); save(); drawDecisions(true); } }, 'Karar ekle'),
    h('p', { class: 'soft' }, 'Yazdıklarınız göndermeden önce bu telefonda taslak olarak saklanır.'),
    submit,
    h('button', { type: 'button', class: 'btn', onclick: async () => {
      if (!await ask('Taslak silinsin mi?', 'Taslağı sil')) return;
      sent = true; dropDraft(id); if (id) go('minute', id); else go('minutes');
    } }, 'Taslağı sil'));
    return [h('h1', {}, id ? 'Tutanağı düzenle' : 'Yeni tutanak'), server?.reason ? h('div', { class: 'note bad' }, h('p', { class: 'text' }, `Geri çevirme sebebi: ${server.reason}`)) : null, self];
  }

  return { decisions, minutes, minute, write };
}
