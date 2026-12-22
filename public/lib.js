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
