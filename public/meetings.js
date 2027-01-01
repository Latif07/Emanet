/* "Toplantılar": open decisions, minutes, writing, approval and printing. The server decides who may do what. */
import { call, h, day, when, toast, ask, choose, icon, question, picker, tellManager } from './lib.js';
import { printView, printMinute } from './print.js';

const STATUS = { pending: 'Onay bekliyor', approved: 'Onaylandı', rejected: 'Geri çevrildi' };
const statusTag = (s) => h('span', { class: `tag ${s}` }, STATUS[s]);
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const shortDay = (s) => s.split('-').reverse().join('.');
const who = (s) => lines(s).join(', '); // decisions keep one responsible person per line
const named = (r) => r.name;
/** One row per person: rows without a name and repeated names (from older lists) are left out. */
const people = (rows) => rows.filter((r, i) => r.name && rows.findIndex((x) => x.name === r.name) === i);
const dayName = (s, today) => new Date(s + 'T12:00').toLocaleDateString('tr', { day: 'numeric', month: 'long', weekday: 'long', ...(s.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) });
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400e3);
/** A date 7 or 14 days, or one calendar month ('m'), after s. */
function later(s, span) {
  const [y, m, d] = s.split('-').map(Number);
  const t = span === 'm' ? new Date(Date.UTC(y, m, Math.min(d, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()))) : new Date(Date.UTC(y, m - 1, d + span));
  return t.toISOString().slice(0, 10);
}

/** The first choice (the board, or "Genel") on a row of its own. */
const leadPicker = (box) => { box.classList.add('lead'); return box; };

export function meetingPages({ S, go, leaveTo, modal, form, field, view, setView, watchView }) {
  const isAdmin = () => S.me.role === 'admin';
  const writeButton = () => h('button', { class: 'btn main wide', onclick: () => go('write') }, icon('pencil'), 'Tutanak yaz');

  /* ---------- decisions ---------- */
  function whenLine(d, late) {
    const [name, text] = d.done ? ['check', 'Yapıldı'] : late ? ['warn', `${daysBetween(d.due, S.today)} gün gecikti`]
      : d.due ? ['calendar', dayName(d.due, S.today)] : ['calendar', 'Son tarih yok'];
    return h('div', { class: 'when' }, icon(name), text);
  }
  /** Opens WhatsApp with the reminder written; the person chooses whom to send it to. Nothing is sent by the app. */
  const remind = (d, unit) => {
    const text = [`Hatırlatma${S.org.name ? ` (${S.org.name})` : ''}`, `${d.num ? `Karar ${d.num}: ` : ''}${d.text}`, unit && `Birim: ${unit}`, d.owner && `Sorumlu: ${who(d.owner)}`, d.due && `Son tarih: ${day(d.due)}`].filter(Boolean).join('\n');
    return h('a', { class: 'link', href: `https://wa.me/?text=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener noreferrer' }, "WhatsApp'ta hatırlat", icon('next'));
  };
  const numberLine = (d) => d.num ? h('div', { class: 'small' }, `Karar ${d.num}`) : null;
  function decisionCard(d, reload) {
    const late = !d.done && d.due && d.due < S.today;
    return h('article', { class: `dec ${late ? 'red' : ''} ${d.done ? 'was' : ''}` },
      h('div', { class: 'in' }, whenLine(d, late), numberLine(d),
        h('p', { class: 'text what' }, d.text),
        h('div', { class: 'soft' }, [who(d.owner), d.unit].filter(Boolean).join(' · ')),
        h('div', { class: 'small' }, [`Toplantı: ${shortDay(d.date)}`, d.due && (late || d.done) && `Son tarih: ${day(d.due)}`].filter(Boolean).join(' · ')),
        d.minute ? h('button', { class: 'link', onclick: () => go('minute', d.minute) }, 'Tutanağı aç', icon('next')) : null,
        d.canMark && !d.done ? remind(d, d.unit) : null),
      d.canMark ? markButton(d, reload) : null);
  }
  const markButton = (d, reload) => h('button', { class: `mark ${d.done ? 'undo' : ''}`, onclick: async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await call(`/decisions/${d.id}`, { body: { done: !d.done } }); toast(d.done ? 'Karar yeniden açıldı.' : 'Karar yapıldı olarak işaretlendi.'); await reload(); } catch (err) { toast(err.message); b.disabled = false; }
  } }, d.done ? null : icon('check'), d.done ? 'Yeniden aç' : 'Yapıldı olarak işaretle');

  async function decisions() {
    const st = { q: '', status: 'open' };
    let items = [], seq = 0, timer;
    const list = h('div', { class: 'stack' }), more = h('button', { class: 'btn', onclick: () => load(true) }, 'Daha fazla göster');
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
    const filters = picker('Durum', [['open', 'Açık'], ['done', 'Yapılan']], st.status, (v) => { st.status = v; load(); return v; });
    await load();
    return [h('h1', {}, 'Kararlar'), filters,
      h('input', { type: 'search', placeholder: 'Karar, sorumlu veya birim ara', 'aria-label': 'Kararlarda ara', oninput: (e) => { st.q = e.target.value; clearTimeout(timer); timer = setTimeout(load, 300); } }),
      list, more, writeButton()];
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
      loadDraft() ? h('p', { class: 'note' }, 'Gönderilmemiş bir taslağınız var. "Tutanak yaz" ile devam edin.') : null,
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
      m.status === 'pending' && !m.canDecide ? h('div', { class: 'note stack' }, h('p', {}, 'Yönetici onaylayınca yayınlanır.'), isAdmin() ? null : tellManager(S, `${day(m.date)} toplantısının tutanağı`)) : null,
      m.canDecide ? h('div', { class: 'row' }, h('button', { class: 'btn ok grow', onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { await call(`/admin/minutes/${id}/approve`, { body: { rev: m.rev } }); toast('Tutanak onaylandı.'); } catch (err) { toast(err.message); }
        again();
      } }, icon('check'), 'Onayla'), h('button', { class: 'btn bad grow', onclick: () => rejectDialog(m, again) }, 'Geri çevir')) : null,
      section(S.org.lesson || 'Ders', m.lesson),
      section('Yoklama', m.attendance.filter((r) => r.name).map((r) => `${{ y: '✓', n: '-', '': '·' }[r.mark]} ${r.name}${r.title ? ` (${r.title})` : ''}`).join('\n')),
      section(m.attendance.length ? 'Misafirler' : 'Katılanlar', m.attendees), section('Gündem', m.agenda), section('Notlar', m.notes),
      m.decisions.length ? h('h2', {}, 'Kararlar') : null,
      ...m.decisions.map((d) => h('article', { class: 'dec' }, h('div', { class: 'in' }, numberLine(d), h('p', { class: 'text what' }, d.text),
        h('div', { class: 'soft' }, [d.unitName && `Birim: ${d.unitName}`, d.owner && `Sorumlu: ${who(d.owner)}`, d.due && `Son tarih: ${day(d.due)}`].filter(Boolean).join(' · ')),
        h('span', { class: `tag ${d.done ? 'approved' : 'pending'}` }, d.done ? 'Yapıldı' : 'Açık'),
        m.canMark && !d.done && m.status === 'approved' ? remind(d, d.unitName) : null),
        m.canMark ? markButton(d, again) : null)),
      m.canEdit ? h('button', { class: `btn ${m.status === 'rejected' ? 'main' : ''}`, onclick: () => go('write', id) }, m.status === 'rejected' ? 'Düzelt ve yeniden gönder' : 'Düzenle') : null,
      h('button', { class: 'btn', onclick: () => printMinute(m, S.org) }, 'PDF / Yazdır'),
      isAdmin() ? h('button', { class: 'btn bad', onclick: async () => {
        const yes = await choose('Tutanak silinsin mi?', 'Tutanak ve kararları kimse göremez; uygulamadan geri alınamaz. Kopyası gerekiyorsa önce Vazgeç deyip "PDF / Yazdır" ile kaydedin.', [[true, 'Sil', 'bad'], [false, 'Vazgeç']]);
        if (!yes) return;
        try { await call(`/admin/minutes/${id}/delete`, { body: { rev: m.rev } }); dropDraft(id); toast('Tutanak silindi.'); go('minutes', null, { replace: true }); } catch (err) { toast(err.message); again(); }
      } }, 'Tutanağı sil') : null,
      printView(m, STATUS[m.status], S.org),
    ];
  }
  function rejectDialog(m, done) {
    const d = modal(h('h2', {}, 'Tutanağı geri çevir'), h('p', { class: 'soft' }, 'Yazan kişi sebebi görür, düzeltip yeniden gönderebilir.'),
      form([field('Sebep', { name: 'reason', maxlength: 300, required: true })], 'Geri çevir', async (v) => {
        await call(`/admin/minutes/${m.id}/reject`, { body: { rev: m.rev, reason: v.reason } }); d.close(); toast('Tutanak geri çevrildi.'); done();
      }), h('button', { class: 'btn', onclick: () => d.close() }, 'Vazgeç'));
  }

  /* ---------- write / edit: three short steps ---------- */
  const STEPS = ['Toplantı', 'Konular ve kararlar', 'Gözden geçir'];
  async function write(id, alive) {
    const server = id ? (await call(`/minutes/${id}`)).minute : null;
    const blank = () => server
      ? { rev: server.rev, unit: server.unitId, date: server.date, lesson: server.lesson, attendance: server.attendance.map((r) => ({ ...r })), attendees: server.attendees, agenda: server.agenda, notes: server.notes, decisions: server.decisions.map((d) => ({ ...d })) }
      : { id: crypto.randomUUID(), unit: isAdmin() ? S.board?.id ?? '' : S.me.unitId, date: S.today, lesson: '', attendance: [], attendees: '', agenda: '', notes: '', decisions: [] };
    let draft = loadDraft(id);
    if (draft && server && draft.rev !== server.rev) {
      // closing the dialog (Escape, back button) must not count as "throw my draft away": ask again
      let keep = null;
      while (keep === null || keep === undefined) {
        keep = await choose('Tutanak sunucuda değişmiş', 'Bu telefonda eski halinden bir taslak var.', [[false, 'Güncel halini aç', 'main'], [true, 'Taslağımı kullan']]);
        if (!alive()) return [];
      }
      if (keep) {
        draft.rev = server.rev;
        // a decision marked done in the meantime stays marked
        for (const d of draft.decisions) d.done = server.decisions.find((x) => x.id === d.id)?.done ?? d.done;
      } else { draft = null; dropDraft(id); }
    }
    if (!alive()) return [];
    draft ||= blank();
    if (!isAdmin()) draft.unit = server?.unitId ?? S.me.unitId; // the account may have moved since the draft was started
    else draft.unit ||= S.board?.id ?? '';
    // the roster is for admins, who are the only ones writing ŞYK minutes
    const roster = isAdmin() ? await call('/admin/roster').then((r) => r.rows, () => null) : null;
    if (!alive()) return [];
    const fromRoster = (marks = []) => people(roster).map((r) => ({ ...r, mark: marks.find((x) => x.title === r.title && x.name === r.name)?.mark || '' }));
    draft.lesson ??= server?.lesson ?? '';
    // A new minute follows the list as it is today; a saved one keeps its own copy.
    if (server) draft.attendance ??= server.attendance.map((r) => ({ ...r }));
    else draft.attendance = roster ? fromRoster(draft.attendance) : draft.attendance || [];
    draft.attendance = people(draft.attendance);
    // Open units a decision can be for, plus closed ones that decisions of this minute already have.
    const forDecisions = new Map(S.units.filter((u) => u.active).map((u) => [u.id, u.name]));
    for (const d of server?.decisions || []) if (d.unit) forDecisions.set(d.unit, d.unitName);
    for (const d of draft.decisions) {
      // a draft from before units on decisions keeps what the server has
      if (d.unit === undefined) d.unit = server?.decisions.find((x) => x.id === d.id)?.unit ?? null;
      else if (d.unit && !forDecisions.has(d.unit)) d.unit = null; // the unit was closed meanwhile
    }
    // base: the history entry of the first step, which is where leaving the screen starts from
    if (!view().step) setView({ step: 1, base: view().d });
    else if (view().step > STEPS.length) setView({ step: STEPS.length });
    const approved = server?.status === 'approved';
    const units = [...(isAdmin() && S.board ? [S.board] : []), ...S.units.filter((u) => u.active || u.id === server?.unitId)];
    const isBoard = () => !!S.board && +draft.unit === S.board.id; // only admins write those
    const unitName = () => isAdmin() ? units.find((u) => u.id === +draft.unit)?.name : server?.unit || S.me.unit;
    const unitOfDecision = (d) => forDecisions.get(d.unit) || unitName();
    const saved = h('p', { class: 'soft saved', role: 'status' }, 'Yazdıklarınız bu telefonda taslak olarak saklanır.');
    let warned = false, sent = false;
    const save = () => {
      if (sent) return;
      try { localStorage.setItem(draftKey(id), JSON.stringify(draft)); saved.textContent = 'Taslak saklandı'; } catch {
        saved.textContent = 'Taslak saklanamıyor';
        if (!warned) { warned = true; toast('Taslak bu telefonda saklanamıyor. Sayfayı kapatmayın.'); }
      }
    };
    const bind = (obj, key, el) => { el.addEventListener('input', () => { obj[key] = el.value; save(); }); return el; };
    const area = (key, max, rows, placeholder) => bind(draft, key, h('textarea', { maxlength: max, rows, placeholder, value: draft[key] }));
    const root = h('div', { class: 'wizard' });

    /** False, after saying why, when a step cannot be left yet. */
    function check(step) {
      if (step === 1) {
        if (isAdmin() && !+draft.unit) { toast('Birim seçin.'); return false; }
        if (!draft.date) { toast('Toplantı tarihini seçin.'); return false; }
        if (draft.date > S.today) { toast('Toplantı tarihi ileride olamaz.'); return false; }
      }
      if (step === 2) {
        // wholly empty decisions are dropped (the server drops them too)
        draft.decisions = draft.decisions.filter((d) => d.text.trim() || d.owner.trim() || d.due);
        const i = draft.decisions.findIndex((d) => !d.text.trim());
        if (i >= 0) { draw(); root.querySelector(`[aria-label="${i + 1}. karar"]`)?.focus(); toast('Karar metnini yazın.'); return false; }
      }
      return true;
    }
    const jump = (step, patch = {}) => { setView({ step, ret: true, ...patch }, true); draw(); };
    let moved = 0, sending = false;
    const tooSoon = () => { if (Date.now() - moved < 500) return true; moved = Date.now(); return false; }; // a double tap must not move twice
    function forward() {
      const v = view(); if (!check(v.step) || tooSoon()) return;
      if (v.ret && v.d > v.base) return history.back(); // opened from the review: return to it
      setView({ step: v.step + 1, ret: false }, true); draw();
    }
    function back() {
      if (tooSoon()) return;
      const v = view(); if (v.d > v.base) return history.back();
      setView({ step: v.step - 1 }); draw();
    }
    const leave = () => { const v = view(); return id ? Math.max(1, v.base - 1) : v.base; };

    function stepMeeting() {
      return [h('h1', {}, id ? 'Tutanağı düzenle' : 'Hangi toplantı?'),
        isAdmin() ? question(null, 'Birim') : h('p', { class: 'soft' }, `Birim: ${unitName()}`),
        isAdmin() ? leadPicker(picker('Birim', units.map((u) => [u.id, u.name]), +draft.unit, (v) => { draft.unit = v; save(); setTimeout(draw); return v; })) : null,
        h('label', {}, 'Toplantı tarihi', bind(draft, 'date', h('input', { type: 'date', required: true, max: S.today, value: draft.date }))),
        ...(isBoard() ? [S.org.lesson ? h('label', {}, `${S.org.lesson} (isteğe bağlı)`, bind(draft, 'lesson', h('input', { maxlength: 200, value: draft.lesson }))) : null, ...attendanceList()].filter(Boolean) : []),
        h('label', {}, isBoard() && draft.attendance.length ? 'Misafirler (isteğe bağlı, her satıra bir kişi)' : 'Katılanlar (her satıra bir kişi)', area('attendees', 3000, isBoard() && draft.attendance.length ? 2 : 6))];
    }
    function attendanceList() {
      if (!draft.attendance.length) {
        return [question(null, 'Yoklama'), roster && people(roster).length
          ? h('button', { type: 'button', class: 'btn', onclick: () => { draft.attendance = fromRoster(); save(); draw(); } }, icon('plus'), 'Kişi listesini ekle')
          : h('p', { class: 'soft' }, roster ? 'Kişi listesi boş. "Rapor ve yönetim" içindeki "Kişiler" ekranından ekleyin.' : 'Kişi listesi alınamadı.')];
      }
      const count = h('p', { class: 'soft', role: 'status' }), box = h('div', { class: 'roll' });
      const paint = () => {
        const n = (m) => draft.attendance.filter((r) => r.mark === m).length;
        count.textContent = `${n('y')} geldi · ${n('n')} gelmedi · ${n('')} boş`;
        box.replaceChildren(...draft.attendance.map((r, i) => {
          const button = (mark, sign, label) => h('button', { type: 'button', class: mark, 'data-k': `${i}${mark}`, 'aria-pressed': r.mark === mark, 'aria-label': `${named(r)}: ${label}`,
            onclick: () => { r.mark = r.mark === mark ? '' : mark; save(); paint(); box.querySelector(`[data-k="${i}${mark}"]`).focus({ preventScroll: true }); } }, sign);
          return h('div', { class: 'person' }, h('span', { class: 'grow' }, h('b', {}, r.name), r.title ? h('small', {}, r.title) : null), button('y', '✓', 'geldi'), button('n', '−', 'gelmedi'));
        }));
      };
      paint();
      return [question(null, 'Yoklama'), h('p', { class: 'soft' }, '✓ geldi, − gelmedi. Seçimi kaldırmak için yeniden dokunun.'), count, box];
    }
    /** A folded choice: the summary says what is chosen, opening it shows every option. */
    function fold(label) {
      const value = h('span', { class: 'grow' }), body = h('div', { class: 'stack' });
      const box = h('details', { class: 'fold' }, h('summary', {}, h('span', { class: 'label' }, label), value, icon('plus')), body);
      return { box, body, show: (text) => { value.textContent = text; } };
    }

    /** One decision as a card: its text, unit, people and date. */
    function decisionForm(d, i) {
      // a blank card joins the draft once something is in it
      const commit = () => { if (!draft.decisions.includes(d)) draft.decisions.push(d); remove.hidden = false; save(); };
      const text = h('textarea', { maxlength: 1000, rows: 3, value: d.text, 'aria-label': `${i + 1}. karar`, placeholder: 'Başlık: kararı buraya yazın', oninput: (e) => { d.text = e.target.value; commit(); } });

      // null: no unit of its own, so it follows the minute. In a board minute that is "Genel".
      const own = isBoard() ? 0 : +draft.unit;
      const choices = [...(own ? [] : [[0, 'Genel']]), ...forDecisions];
      if (own && !forDecisions.has(own)) choices.unshift([own, unitName()]);
      const unit = fold('Birim');
      const showUnit = () => unit.show(choices.find(([v]) => v === (d.unit ?? own))?.[1] || 'Seçin');
      const unitBox = picker('Hangi birim?', choices, d.unit ?? own, (v) => { d.unit = v === own ? null : v; commit(); showUnit(); return v; });
      if (!own) leadPicker(unitBox);
      unit.body.append(unitBox); showUnit();

      // everybody on the people list, then whoever else was written as attending; for ŞYK the board itself too
      const names = [...new Set([...(isBoard() ? [S.org.board] : []), ...people(roster || []).map((r) => r.name), ...draft.attendance.map((r) => r.name), ...lines(draft.attendees).map((x) => x.slice(0, 80))])];
      const owner = fold('Kim yapacak');
      let typing = lines(d.owner).some((n) => !names.includes(n));
      function drawOwner() {
        const chosen = lines(d.owner), others = chosen.filter((n) => !names.includes(n));
        const set = (list) => { d.owner = [...new Set(list)].join('\n'); commit(); owner.show(who(d.owner) || 'Seçin'); };
        const chip = (label, on, onclick, iconName) => h('button', { type: 'button', 'aria-pressed': on, onclick }, on ? icon('check') : iconName ? icon(iconName) : null, h('span', {}, label));
        const input = h('input', { maxlength: 300, value: others.join(', '), placeholder: 'Adını yazın (birden çoksa virgülle)', 'aria-label': 'Sorumlu',
          oninput: (e) => set([...lines(d.owner).filter((n) => names.includes(n)), ...e.target.value.split(',').map((x) => x.trim().slice(0, 80)).filter(Boolean)]) });
        owner.show(who(d.owner) || 'Seçin');
        owner.body.replaceChildren(h('div', { class: 'opts', role: 'group', 'aria-label': 'Kim yapacak?' },
          ...names.map((n) => chip(n, chosen.includes(n), () => { set(chosen.includes(n) ? chosen.filter((x) => x !== n) : [...chosen, n]); drawOwner(); [...owner.body.querySelectorAll('button')][names.indexOf(n)].focus({ preventScroll: true }); })),
          chip(names.length ? 'Başka kişi' : 'Kişi yaz', typing, () => { typing = !typing; if (!typing) set(chosen.filter((n) => names.includes(n))); drawOwner(); if (typing) owner.body.querySelector('input').focus(); }, 'plus')),
          ...(typing ? [input] : []));
      }
      drawOwner();

      const due = fold('Son tarih');
      function drawDue(picking) {
        const quick = [[7, '1 hafta'], [14, '2 hafta'], ['m', '1 ay']];
        const match = d.due && draft.date ? quick.find(([span]) => later(draft.date, span) === d.due)?.[0] : null;
        const current = picking ? 'pick' : !d.due ? 'none' : match ?? 'pick';
        const set = (value) => { d.due = value; commit(); due.show(value ? day(value) : 'Tarih yok'); };
        const input = h('input', { type: 'date', value: d.due, 'aria-label': 'Son tarih', oninput: (e) => set(e.target.value) });
        due.show(d.due ? day(d.due) : 'Tarih yok');
        due.body.replaceChildren(picker('Ne zamana kadar?', [...quick, ['pick', 'Tarih seç', 'calendar'], ['none', 'Tarih yok']], current, (v) => {
          if (v === 'pick') drawDue(true);
          else {
            if (v !== 'none' && !draft.date) { toast('Önce toplantı tarihini seçin.'); return current; }
            set(v === 'none' ? '' : later(draft.date, v)); drawDue();
          }
          return v;
        }), ...(current === 'pick' ? [input] : d.due ? [h('p', { class: 'soft' }, `Son tarih: ${day(d.due)} (toplantıdan sayılır)`)] : []));
      }
      drawDue();

      const remove = h('button', { type: 'button', class: 'link bad', hidden: !draft.decisions.includes(d), onclick: async () => {
        if (d.text && !await ask('Bu karar silinsin mi?', 'Kararı sil')) return;
        draft.decisions.splice(draft.decisions.indexOf(d), 1); save(); draw(true);
      } }, 'Kararı sil');

      return h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, `${i + 1}. karar`), remove), text,
        unit.box, owner.box, due.box,
        h('label', { class: 'checkline' }, h('input', { type: 'checkbox', class: 'check', checked: !!d.done, onchange: (e) => { d.done = e.target.checked; commit(); } }), 'Bu karar yapıldı'));
    }

    function stepTopics() {
      const shown = draft.decisions.length ? draft.decisions : [{ text: '', owner: '', due: '', unit: null, done: false }];
      return [h('h1', {}, 'Konular ve kararlar'),
        h('label', {}, isBoard() ? 'Geçen haftanın değerlendirmesi ve gündem (her satıra bir madde)' : 'Gündem (her satıra bir madde)', area('agenda', 5000, 6)),
        h('label', {}, 'Notlar', area('notes', 10000, 5)),
        h('h2', {}, 'Kararlar'),
        h('p', { class: 'visible' }, icon('eye'), h('span', {}, 'Onaylanınca karar metni, sorumlu, son tarih ve birim bütün hesaplarda görünür. Gizli bilgiyi karara değil notlara yazın.')),
        ...shown.map(decisionForm),
        h('button', { type: 'button', class: 'btn', onclick: () => {
          if (!draft.decisions.length || draft.decisions.some((d) => !d.text.trim())) return toast('Karar metnini yazın.');
          if (draft.decisions.length >= 50) return toast('En fazla 50 karar.');
          draft.decisions.push({ text: '', owner: '', due: '', unit: null, done: false }); save(); draw(true);
          root.querySelector(`[aria-label="${draft.decisions.length}. karar"]`).focus();
        } }, icon('plus'), 'Bir karar daha ekle')];
    }

    function stepReview(submit) {
      const part = (title, content, step) => h('section', { class: 'card' },
        h('div', { class: 'row' }, h('h2', { class: 'grow' }, title), h('button', { type: 'button', class: 'link', 'aria-label': `${title}: değiştir`, onclick: () => jump(step) }, 'Değiştir')),
        h('p', { class: `text ${content ? '' : 'soft'}` }, content || 'Boş'));
      return [h('h1', {}, 'Gözden geçirin'),
        part('Toplantı', [unitName() && `Birim: ${unitName()}`, draft.date && `Tarih: ${day(draft.date)}`].filter(Boolean).join('\n'), 1),
        ...(isBoard() ? [S.org.lesson ? part(S.org.lesson, draft.lesson.trim(), 1) : null,
          part('Yoklama', [['y', 'Geldi'], ['n', 'Gelmedi']].map(([m, label]) => { const r = draft.attendance.filter((x) => x.mark === m); return r.length ? `${label} (${r.length}): ${r.map(named).join(', ')}` : ''; }).filter(Boolean).join('\n'), 1)] : []),
        part(isBoard() && draft.attendance.length ? 'Misafirler' : 'Katılanlar', draft.attendees.trim(), 1),
        part('Gündem', draft.agenda.trim(), 2),
        part('Notlar', draft.notes.trim(), 2),
        h('h2', {}, `Kararlar (${draft.decisions.length})`),
        ...draft.decisions.map((d, n) => h('article', { class: 'dec' }, h('div', { class: 'in' }, h('p', { class: 'text what' }, d.text),
          h('div', { class: 'soft' }, [unitOfDecision(d), who(d.owner), d.due && `Son tarih: ${day(d.due)}`, d.done && 'Yapıldı'].filter(Boolean).join(' · ')),
          h('button', { type: 'button', class: 'link', 'aria-label': `${n + 1}. kararı değiştir`, onclick: () => jump(2) }, 'Değiştir', icon('next'))))),
        draft.decisions.length ? null : h('button', { type: 'button', class: 'btn', onclick: () => jump(2) }, icon('plus'), 'Karar ekle'),
        h('p', { class: 'visible' }, icon('eye'), h('span', {}, 'Onaylanınca kararlar bütün hesaplarda görünür.')),
        submit];
    }

    async function send(e) {
      if (sending) return;
      const submit = e.currentTarget;
      if (!check(1)) return jump(1);
      if (!check(2)) return jump(2);
      submit.disabled = sending = true;
      const from = leave();
      try {
        const r = await call(id ? `/minutes/${id}` : '/minutes', { body: draft });
        sent = true; dropDraft(id); toast(approved ? 'Kaydedildi.' : 'Tutanak onaya gönderildi.');
        if (alive()) leaveTo(from, 'minute', r.id);
      } catch (err) {
        submit.disabled = sending = false;
        draw();
        if (err.status === 401) return toast('Oturumunuz kapanmış. Taslak saklandı; sayfayı yenileyip tekrar giriş yapın.');
        toast(err.message);
        if (!alive()) return;
        if (err.code === 'stale') return go('write', id); // offers the current text or the draft
        if (err.code === 'exists') { // sent before, but the answer got lost: carry what is on the phone over to that minute
          const minute = draft.id;
          try { localStorage.setItem(draftKey(minute), JSON.stringify({ ...draft, rev: '' })); } catch { return; }
          sent = true; dropDraft(); leaveTo(view().base, 'write', minute);
        }
      }
    }

    function draw(keepPlace) {
      const v = view(), step = v.step || 1, y = scrollY;
      const primary = step < 3
        ? h('button', { type: 'button', class: 'btn main next', onclick: forward }, v.ret ? 'Kaydet ve gözden geçir' : 'Kaydet ve devam et', icon('next'))
        : h('button', { type: 'button', class: 'btn main next', disabled: sending, onclick: send }, approved ? 'Kaydet' : 'Onaya gönder');
      root.replaceChildren(
        h('div', { class: 'prog', 'aria-hidden': 'true' }, ...STEPS.map((_, i) => h('span', { class: i < step ? 'on' : '' }))),
        h('p', { class: 'soft' }, `${step}. adım / 3 · ${STEPS[step - 1]}`),
        ...(server?.reason && (step === 1 || step === 3) ? [h('div', { class: 'note bad' }, h('p', { class: 'text' }, `Geri çevirme sebebi: ${server.reason}`))] : []),
        ...[stepMeeting, stepTopics, () => stepReview(primary)][step - 1]().filter(Boolean),
        ...(step < 3 ? [primary] : []),
        ...(step > 1 ? [h('button', { type: 'button', class: 'btn flat', onclick: back }, 'Geri dön')] : []),
        saved,
        h('button', { type: 'button', class: 'btn flat bad', onclick: async () => {
          if (!await ask('Taslak silinsin mi? Yalnız bu telefonda duruyor; geri alınamaz.', 'Taslağı sil')) return;
          sent = true; dropDraft(id); leaveTo(leave(), id ? 'minute' : 'minutes', id);
        } }, 'Taslağı sil'));
      scrollTo(0, keepPlace === true ? y : 0);
    }
    watchView(draw); draw();
    return [root];
  }

  return { decisions, minutes, minute, write };
}
