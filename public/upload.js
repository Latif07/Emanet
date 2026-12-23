import { call, choose, h, hex, when } from './lib.js';

const PART = 5 * 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Parça parça özet: büyük video belleğe bütün olarak alınmaz. */
async function fingerprint(file) {
  const hashes = [];
  for (let i = 0; i < file.size; i += PART) hashes.push(hex(await crypto.subtle.digest('SHA-256', await file.slice(i, i + PART).arrayBuffer())));
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${file.size}:${hashes.join('')}`)));
}
/** Listede görünen küçük önizleme. Dosyanın aslı değiştirilmez. */
async function makeThumb(file) {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) return null;
  try {
    const b = await createImageBitmap(file), k = Math.min(1, 240 / Math.min(b.width, b.height));
    const c = h('canvas', {}); c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close();
    const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.75)); return out && out.size <= 200000 ? out : null;
  } catch { return null; }
}

export class Uploader {
  items = []; #running = false; #dupAll = null; #draw; #lock = null;
  constructor(draw) { this.#draw = draw; }
  busy() { return this.items.some((i) => ['wait', 'hash', 'send', 'offline'].includes(i.state)); }
  clear() { this.items = []; this.#draw(); }
  add(files, meta) { this.items.push(...files.map((file) => ({ file, meta, state: 'wait', progress: 0 }))); this.#run(); }
  retry(i) { i.state = 'wait'; this.#run(); }
  async #run() {
    this.#draw(); if (this.#running) return; this.#running = true;
    try { this.#lock = await navigator.wakeLock?.request('screen'); } catch { /* ekran kilidi desteklenmiyor */ }
    for (let i; (i = this.items.find((x) => x.state === 'wait'));) {
      try { await this.#one(i); } catch (e) { i.state = 'error'; i.error = e.message; }
      this.#draw();
    }
    this.#running = false; this.#dupAll = null; this.#lock?.release().catch(() => {}); this.#lock = null;
  }
  /** Bağlantı kopunca bekleyip aynı isteği yineler. */
  async #again(i, fn) {
    for (let n = 0; ; n++) {
      try { const r = await fn(); if (i.state === 'offline') i.state = 'send'; return r; } catch (e) {
        if (![0, 500, 502, 503, 504].includes(e.status) || (e.status && n >= 6)) throw e;
        i.state = 'offline'; this.#draw(); await sleep(Math.min(15000, 1000 * 2 ** n));
      }
    }
  }
  async #one(i) {
    const { file, meta } = i; if (!file.size) throw new Error('Dosya boş görünüyor.');
    i.state = 'hash'; this.#draw(); let hash;
    try { hash = await fingerprint(file); } catch { throw new Error('Dosya okunamadı. Yeniden seçin.'); }
    const body = { name: file.name, size: file.size, mime: file.type, hash, note: meta.note, date: meta.date, unit: meta.unit };
    let up; i.state = 'send';
    try { up = await this.#again(i, () => call('/files', { body })); } catch (e) {
      if (!e.duplicate) throw e;
      const pick = await this.#duplicate(i, e.duplicate); if (pick === 'skip') { i.state = 'skipped'; return; }
      up = await this.#again(i, () => call('/files', { body: { ...body, duplicate: pick } }));
    }
    let offset = up.offset;
    i.progress = offset / file.size; this.#draw();
    // Drive parçaları sırayla alır; sunucu her seferinde sıradaki baytı söyler.
    for (let stuck = 0; offset < file.size;) {
      const r = await this.#again(i, () => call(`/files/${up.id}/parts/${offset}`, { method: 'PUT', raw: true, body: file.slice(offset, offset + PART) }));
      stuck = r.offset > offset ? 0 : stuck + 1;
      if (stuck > 6) throw new Error('Yükleme ilerlemiyor. Tekrar deneyin.');
      offset = r.offset; i.progress = offset / file.size; this.#draw();
    }
    const t = await makeThumb(file); if (t) await call(`/files/${up.id}/thumb`, { method: 'PUT', raw: true, body: t }).catch(() => {});
    await this.#again(i, () => call(`/files/${up.id}/complete`, { body: {} }));
    i.progress = 1; i.state = 'done';
  }
  async #duplicate(i, d) {
    if (this.#dupAll && !(this.#dupAll === 'replace' && !d.canReplace)) return this.#dupAll;
    const more = this.items.some((x) => x.state === 'wait'), box = h('input', { type: 'checkbox', style: 'width:22px;min-height:22px;height:22px' });
    const pick = await choose('Bu dosya daha önce yüklenmiş', `${i.file.name}: aynı dosyayı ${d.user}, ${when(d.at)} tarihinde "${d.name}" adıyla yüklemiş.`, [['skip', 'Vazgeç, yükleme', 'main'], ['keep', 'İkisi de kalsın'], ...(d.canReplace ? [['replace', 'Eskisinin yerine koy']] : [])],
      more ? h('label', { style: 'display:flex;gap:10px;align-items:center;font-size:16px' }, box, 'Kalan dosyalara da uygula') : null) || 'skip';
    if (box.checked) this.#dupAll = pick; return pick;
  }
}
