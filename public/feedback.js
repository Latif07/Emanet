// "Yorum yaz" window, the same file in every LT Digital app.
// <script src="feedback.js" data-app="App name" data-version="1.0"></script>, then any element with [data-feedback] opens it.
// window.ltFeedback({ about, title, intro }): a window for one subject; about is written above the sent message.
// data-adult: a sum is asked first (apps for children). The comment is only sent to the developer; nobody can read it from the app.
(function () {
  'use strict';
  const script = document.currentScript, conf = script ? script.dataset : {};
  const PROJECT = 'projects/tecvid-ogren/databases/(default)/documents';
  const TEXT = {
    tr: { title: 'Yorum yaz', intro: 'Beğendiğin, eksik bulduğun ya da istediğin bir şeyi yaz.', message: 'Mesajın', name: 'Adın (istersen)', send: 'Gönder', sending: 'Gönderiliyor…', close: 'Kapat', empty: 'Önce bir mesaj yaz.', done: 'Teşekkürler, yorumun ulaştı.', offline: 'İnternet bağlantısı yok. Mesajın duruyor, sonra tekrar dene.', failed: 'Şu an gönderilemedi. Mesajın duruyor, sonra tekrar dene.', note: 'Mesajın, uygulama ve cihaz bilgisiyle birlikte yalnız geliştiriciye gider. Cevap istersen iletişim bilgini de yaz.', adult: 'Bu bölüm büyükler için', sum: (a, b) => `${a} × ${b} kaç eder?`, go: 'Devam', wrong: 'Olmadı, tekrar dene.' },
    en: { title: 'Send feedback', intro: 'Tell us what you like, what is missing or what you would like to see.', message: 'Your message', name: 'Your name (optional)', send: 'Send', sending: 'Sending…', close: 'Close', empty: 'Write a message first.', done: 'Thank you, we received your message.', offline: 'You are offline. Your message is kept, try again later.', failed: 'Could not send right now. Your message is kept, try again later.', note: 'Your message goes only to the developer, with the app and device details. Add your contact details if you want a reply.', adult: 'This part is for grown-ups', sum: (a, b) => `What is ${a} × ${b}?`, go: 'Continue', wrong: 'Not quite, try again.' },
  };
  const CSS = `
    dialog.lt-fb { box-sizing: border-box; width: min(420px, calc(100vw - 24px)); height: fit-content; min-height: 0; max-height: calc(100dvh - 24px); inset: 0; margin: auto; padding: 20px; border: 0; border-radius: 18px; background: #fff; color: #1d2624; font: 400 16px/1.5 system-ui, sans-serif; text-align: start; overflow-y: auto; box-shadow: 0 20px 60px rgba(0, 0, 0, .35); }
    dialog.lt-fb::backdrop { background: rgba(10, 16, 14, .55); }
    .lt-fb * { box-sizing: border-box; font-family: inherit; letter-spacing: normal; text-transform: none; }
    .lt-fb .fb-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 6px; }
    .lt-fb h2 { margin: 0; font-size: 20px; line-height: 1.3; font-weight: 700; color: inherit; }
    .lt-fb p { margin: 0 0 12px; font-size: 15px; color: inherit; }
    .lt-fb label { display: block; margin: 0 0 12px; font-size: 14px; font-weight: 600; color: inherit; }
    .lt-fb textarea, .lt-fb input { display: block; width: 100%; margin: 6px 0 0; padding: 12px; border: 1.5px solid #b9c4c0; border-radius: 12px; background: #fff; color: #1d2624; font-size: 16px; font-weight: 400; line-height: 1.45; }
    .lt-fb textarea { min-height: 128px; resize: vertical; }
    .lt-fb textarea:focus, .lt-fb input:focus { outline: 2px solid #0f5a45; outline-offset: 1px; }
    .lt-fb button { min-height: 48px; border: 0; border-radius: 12px; font-size: 16px; font-weight: 700; cursor: pointer; }
    .lt-fb button:focus-visible { outline: 3px solid #b8892b; outline-offset: 2px; }
    .lt-fb .fb-go { width: 100%; background: #0f5a45; color: #fff; } .lt-fb .fb-go:disabled { opacity: .6; }
    .lt-fb .fb-x { flex: none; width: 44px; min-height: 44px; padding: 0; background: #eef2f0; color: #1d2624; font-size: 20px; line-height: 1; }
    .lt-fb .fb-say { min-height: 0; margin: 10px 0 0; font-weight: 600; } .lt-fb .fb-say.bad { color: #a3271b; } .lt-fb .fb-say.good { color: #0f5a45; }
    .lt-fb .fb-say:empty { display: none; } .lt-fb .fb-note { margin: 12px 0 0; font-size: 13px; color: #55625d; }
    @media (prefers-color-scheme: dark) { dialog.lt-fb { background: #1b2321; color: #eef3f1; } .lt-fb textarea, .lt-fb input { background: #111816; color: #eef3f1; border-color: #53625d; } .lt-fb .fb-x { background: #2b3633; color: #eef3f1; } .lt-fb .fb-go { background: #1f7d62; } .lt-fb .fb-note { color: #b3c0bb; } .lt-fb .fb-say.good { color: #7fd3b6; } .lt-fb .fb-say.bad { color: #ff9d90; } }`;
  let draft = { text: '', name: '' }, styled = false;

  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const language = given => TEXT[String(given || conf.lang || document.documentElement.lang || 'tr').slice(0, 2)] || TEXT.en;
  function style() {   // a constructed sheet also works where the page's security header forbids <style>
    if (styled) return; styled = true;
    try { const s = new CSSStyleSheet(); s.replaceSync(CSS); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; }
    catch (e) { document.head.append(el('style', { textContent: CSS })); }
  }
  async function send({ text, name, app, version }) {
    const id = [...crypto.getRandomValues(new Uint8Array(10))].map(b => b.toString(16).padStart(2, '0')).join('');
    const info = [version || conf.version || '', document.documentElement.lang, `${innerWidth}x${innerHeight}`, navigator.userAgent].filter(Boolean).join(' · ');
    const value = (v, max) => ({ stringValue: String(v || '').slice(0, max) });
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 15000);
    try {
      const r = await fetch(`https://firestore.googleapis.com/v1/${PROJECT}:commit`, { method: 'POST', signal: abort.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ writes: [{
        update: { name: `${PROJECT}/feedback/${id}`, fields: { app: value(app || conf.app, 40), text: value(text, 1500), name: value(name, 60), info: value(info, 600) } },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }], currentDocument: { exists: false } }] }) });
      if (!r.ok) throw new Error('feedback ' + r.status);
    } finally { clearTimeout(timer); }
  }
  function open(options = {}) {
    if (document.querySelector('dialog.lt-fb')) return;
    const about = options.about || '';
    if ((draft.about || '') !== about) draft = { text: '', name: draft.name, about };   // an unsent text stays with its own subject
    style();
    const T = language(options.lang), box = el('dialog', { className: 'lt-fb' }), shut = () => { box.close(); box.remove(); };
    const say = el('p', { className: 'fb-say' }); say.setAttribute('role', 'status');
    const tell = (text, kind) => { say.textContent = text; say.className = 'fb-say ' + (kind || ''); };
    const close = el('button', { type: 'button', className: 'fb-x', textContent: '✕', onclick: () => shut() }); close.setAttribute('aria-label', T.close);
    const head = title => { const h = el('h2', { textContent: title, id: 'lt-fb-title' }); return el('div', { className: 'fb-top' }, h, close); };
    box.setAttribute('aria-labelledby', 'lt-fb-title');

    const form = () => {
      const text = el('textarea', { maxLength: 1500 - (about ? about.length + 1 : 0), value: draft.text, oninput: () => { draft.text = text.value; tell(''); } });
      const name = el('input', { maxLength: 60, value: draft.name, autocomplete: 'name', oninput: () => { draft.name = name.value; } });
      const go = el('button', { type: 'submit', className: 'fb-go', textContent: T.send });
      const f = el('form', { noValidate: true, onsubmit: async e => {
        e.preventDefault();
        if (!text.value.trim()) { tell(T.empty, 'bad'); return text.focus(); }
        if (!navigator.onLine) return tell(T.offline, 'bad');
        go.disabled = true; go.textContent = T.sending; tell('');
        try { await send({ text: (about ? about + '\n' : '') + text.value.trim(), name: name.value.trim(), app: options.app, version: options.version }); draft = { text: '', name: name.value, about }; text.value = ''; tell(T.done, 'good'); }
        catch (err) { tell(T.failed, 'bad'); }
        go.disabled = false; go.textContent = T.send;
      } }, el('label', {}, T.message, text), el('label', {}, T.name, name), go, say, el('p', { className: 'fb-note', textContent: T.note }));
      box.replaceChildren(head(options.title || T.title), el('p', { textContent: options.intro || T.intro }), f); text.focus();
    };
    const gate = () => {
      const a = 6 + Math.floor(Math.random() * 4), b = 6 + Math.floor(Math.random() * 4);
      const answer = el('input', { inputMode: 'numeric', autocomplete: 'off', maxLength: 3 });
      const f = el('form', { noValidate: true, onsubmit: e => { e.preventDefault(); if (+answer.value === a * b) { tell(''); form(); } else { answer.value = ''; tell(T.wrong, 'bad'); answer.focus(); } } },
        el('label', {}, T.sum(a, b), answer), el('button', { type: 'submit', className: 'fb-go', textContent: T.go }), say);
      box.replaceChildren(head(T.adult), f); answer.focus();
    };
    // The page behind must not react to keys and taps meant for this window (games, shortcuts, swipes)
    for (const type of ['keydown', 'keyup', 'pointerdown', 'pointermove', 'touchstart', 'touchmove', 'click']) box.addEventListener(type, e => e.stopPropagation());
    box.addEventListener('click', e => { if (e.target === box) shut(); });
    // The phone's Back closes this window only: it takes this history entry, and the page behind never hears of it
    let entry = true;
    const back = e => { e.stopImmediatePropagation(); removeEventListener('popstate', back, true); entry = false; if (box.open) box.close(); };
    box.addEventListener('close', () => { box.remove(); if (entry) history.back(); });   // ✕, a tap outside, Escape
    document.body.append(box); box.showModal();
    try { history.pushState(Object.assign({}, history.state, { ltFeedback: 1 }), ''); addEventListener('popstate', back, true); } catch (e) { entry = false; }
    if (conf.adult !== undefined || options.adult) gate(); else form();
  }
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-feedback]'); if (b) { e.preventDefault(); open(); } });
  window.ltFeedback = open;
})();
