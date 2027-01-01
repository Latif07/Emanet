export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (['value', 'checked', 'selected', 'hidden', 'disabled', 'multiple'].includes(k) && k in el) el[k] = v;
    else if (k.startsWith('aria-')) el.setAttribute(k, String(v));
    else if (v === true) el.setAttribute(k, ''); else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...kids.filter((x) => x != null && x !== false)); return el;
}
export async function call(path, { method, body, raw, signal } = {}) {
  let r;
  try {
    r = await fetch('/api' + path, { method: method || (body ? 'POST' : 'GET'), signal, headers: { 'x-emanet': '1', ...(body && !raw ? { 'content-type': 'application/json' } : {}) }, body: raw ? body : body && JSON.stringify(body) });
  } catch { throw Object.assign(new Error('İnternet bağlantısı yok gibi görünüyor.'), { status: 0 }); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Sunucu yanıt vermedi. Tekrar deneyin.'), { ...data, status: r.status });
  return data;
}
export const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export async function deriveKey(username, password) {
  const e = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', e.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 210000, salt: e.encode('emanet:' + username.trim().toLowerCase()) }, k, 256));
}
export const size = (n) => n >= 1073741824 ? (n / 1073741824).toLocaleString('tr', { maximumFractionDigits: 1 }) + ' GB' : n >= 1048576 ? Math.round(n / 1048576) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
export const when = (ms) => new Date(ms).toLocaleString('tr', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(new Date(ms).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
export const day = (s) => new Date(s + 'T12:00').toLocaleDateString('tr', { day: 'numeric', month: 'long', year: 'numeric' });
export const kind = (f) => f.mime.startsWith('video/') ? 'Video' : f.mime.startsWith('image/') ? 'Foto' : f.mime.startsWith('audio/') ? 'Ses' : (/\.(\w{1,5})$/.exec(f.name)?.[1] || 'Dosya').toUpperCase();
let t;
export function toast(m) { const el = document.getElementById('toast'); el.textContent = m; el.className = 'on'; clearTimeout(t); t = setTimeout(() => { el.className = ''; }, 4500); }
/** choices: [[değer, yazı, sınıf]] */
export function choose(title, body, choices, extra) {
  return new Promise((res) => {
    let out = null;
    const d = h('dialog', {}, h('div', { class: 'stack' }, h('h2', {}, title), body ? h('p', { class: 'soft' }, body) : null, extra, ...choices.map(([v, l, c]) => h('button', { class: `btn wide ${c || ''}`, onclick: () => { out = v; d.close(); } }, l))));
    d.addEventListener('close', () => { d.remove(); res(out); }); document.body.append(d); d.showModal();
  });
}
export const ask = async (q, yes) => !!await choose(q, '', [[true, yes, 'main'], [false, 'Vazgeç']]);
/* ---------- shared pieces of the screens ---------- */
// Line icons, drawn here because the content security policy allows no outside files.
const ICONS = {
  back: 'M14.5 5l-7 7 7 7', next: 'M9.5 5l7 7-7 7', check: 'M5 12.5l4.5 4.5L19 7.5', plus: 'M12 5v14M5 12h14',
  user: 'M12 4.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20.5c1.3-4 4-5.5 7.5-5.5s6.2 1.5 7.5 5.5',
  pencil: 'M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19zM14.5 6.5l3 3',
  camera: 'M4 8h3l2-3h6l2 3h3v12H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
  done: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12.5l2.8 2.8 5.7-5.8',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM9 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  warn: 'M12 4L2.8 20h18.4zM12 10v4.5M12 17.3v.2',
  calendar: 'M4 6h16v15H4zM4 10.5h16M8.5 3v4M15.5 3v4',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  file: 'M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h7',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', class: 'ic', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  path.setAttribute('d', ICONS[name]); svg.append(path); return svg;
}
/** A large full width row that leads to another screen. */
export const row = (iconName, title, onclick, { sub, badge, cls = '' } = {}) => h('button', { type: 'button', class: `line ${cls}`, onclick },
  icon(iconName), h('span', { class: 'grow' }, h('b', {}, title), sub ? h('small', {}, sub) : null), badge ? h('span', { class: 'badge' }, badge) : null, icon('next'));
/** A numbered question heading; without a number it is a plain one. */
export const question = (n, label) => h('h2', { class: 'sh' }, n ? h('span', { class: 'stepn' }, n) : null, label);
/** A group of large choice buttons. choices: [[value, label, iconName]] */
export function picker(label, choices, selected, onpick) {
  const box = h('div', { class: 'opts', role: 'group', 'aria-label': label });
  const draw = (current) => box.replaceChildren(...choices.map(([v, l, i]) => h('button', {
    type: 'button', 'aria-pressed': v === current, onclick: () => { const next = onpick(v); draw(next); box.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true }); },
  }, v === current ? icon('check') : i ? icon(i) : null, h('span', {}, l))));
  draw(selected); return box;
}

/** Opens WhatsApp with a short note for the manager; the person picks the chat and sends it. The app sends nothing itself. */
export const tellManager = (S, what) => h('a', { class: 'btn', target: '_blank', rel: 'noopener noreferrer',
  href: `https://wa.me/?text=${encodeURIComponent([`Onay bekliyor${S.org.name ? ` (${S.org.name})` : ''}`, S.me.unit && `Birim: ${S.me.unit}`, what, location.origin].filter(Boolean).join('\n'))}` },
  "Yöneticiye WhatsApp'la bildir");
