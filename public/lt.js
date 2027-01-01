// "Add as an app" and "Made by LT Digital", the same file in every LT Digital app.
// <script src="lt.js"></script> in the head, then <lt-foot></lt-foot> at the bottom of a page.
// data-kids, or <lt-foot kids>: the maker's name is only text, so that a child does not leave the app. <lt-foot credit>: no install button there. <lt-foot row>: side by side, for a page that must stay short.
(function () {
  'use strict';
  const script = document.currentScript, conf = script ? script.dataset : {};
  const HOME = 'https://ltdigital.pages.dev/';
  const TEXT = {
    tr: { add: 'Uygulama olarak ekle', by: 'Yapan:', close: 'Anladım', done: 'Eklendi ✓', title: 'Uygulama olarak ekle',
      ios: [['Aşağıdaki ', ['Paylaş'], ' simgesine dokun. Göremezsen önce ', ['⋯'], ' simgesine dokun.'], ['Listeyi kaydır, ', ['Ana Ekrana Ekle'], ' yazısına dokun.'], ['Sağ üstte ', ['Ekle'], ' yazısına dokun.']],
      android: [['Tarayıcının ', ['⋮'], ' menüsünü aç.'], [['Ana ekrana ekle'], ' ya da ', ['Uygulamayı yükle'], ' yazısına dokun.'], ['Çıkan soruda ', ['Yükle'], ' ya da ', ['Ekle'], ' de.']],
      desktop: [['Bu sayfayı ', ['Chrome'], ' ya da ', ['Edge'], ' ile aç.'], ['Adres çubuğunun sağındaki ', ['yükle'], ' simgesine bas; yoksa menüden ', ['Yükle'], ' de.'], ['Mac’te Safari ile: ', ['Dosya → Dock’a Ekle'], '.']] },
    en: { add: 'Add as an app', by: 'Made by', close: 'Got it', done: 'Added ✓', title: 'Add as an app',
      ios: [['Tap the ', ['Share'], ' icon. If you cannot see it, tap ', ['⋯'], ' first.'], ['Scroll the list and tap ', ['Add to Home Screen'], '.'], ['Tap ', ['Add'], ' at the top right.']],
      android: [['Open the browser’s ', ['⋮'], ' menu.'], ['Tap ', ['Add to Home screen'], ' or ', ['Install app'], '.'], ['Then tap ', ['Install'], ' or ', ['Add'], '.']],
      desktop: [['Open this page in ', ['Chrome'], ' or ', ['Edge'], '.'], ['Press the ', ['install'], ' icon at the right of the address bar, or choose ', ['Install'], ' in the menu.'], ['On a Mac with Safari: ', ['File → Add to Dock'], '.']] },
  };
  const CSS = `
    :host { display: block; box-sizing: border-box; width: 100%; padding: 18px 12px 14px; text-align: center; font: 500 15px/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: inherit; }
    :host([row]) { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0 10px; padding: 4px 0; font-size: 14px; }
    :host([row]) .add { margin: 0; padding: 0 13px; gap: 7px; }
    :host([hidden]) { display: none; }
    @media print { :host { display: none; } }
    button, a { font: inherit; color: inherit; -webkit-tap-highlight-color: transparent; }
    .add { display: inline-flex; align-items: center; gap: 9px; min-height: 48px; margin: 0 0 6px; padding: 0 20px; border: 1.5px solid currentColor; border-radius: 999px; background: none; font-weight: 700; cursor: pointer; }
    .add svg { width: 20px; height: 20px; flex: none; }
    .by { display: flex; align-items: center; justify-content: center; gap: 5px; margin: 0; opacity: .85; }
    .by a { display: inline-flex; align-items: center; min-height: 44px; font-weight: 700; text-underline-offset: 3px; }
    :focus-visible { outline: 3px solid #b8892b; outline-offset: 2px; }
    dialog { box-sizing: border-box; width: min(400px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); margin: auto; padding: 22px; border: 0; border-radius: 20px; background: #fff; color: #1d2624; text-align: left; font-size: 17px; overflow: auto; }
    dialog::backdrop { background: rgba(10, 16, 14, .55); }
    h2 { margin: 0 0 14px; font-size: 21px; line-height: 1.25; }
    ol { margin: 0 0 18px; padding: 0; list-style: none; counter-reset: n; }
    li { position: relative; min-height: 32px; margin: 0 0 12px; padding: 3px 0 0 44px; counter-increment: n; }
    li::before { content: counter(n); position: absolute; left: 0; top: 0; width: 32px; height: 32px; border-radius: 50%; background: #e7f0ec; color: #0f5a45; font-weight: 700; text-align: center; line-height: 32px; }
    dialog button { width: 100%; min-height: 50px; border: 0; border-radius: 14px; background: #0f5a45; color: #fff; font-weight: 700; cursor: pointer; }`;
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="3"/><path d="M12 7v7M9 11.500l3 3 3-3"/></svg>';
  const agent = navigator.userAgent;
  // an iPad says it is a Mac, but a Mac has no touch screen
  const device = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(agent) ? 'android' : 'desktop';
  const framed = (() => { try { return window.top !== window; } catch (e) { return true; } })();
  // Already an app (added, or an APK), or shown inside another page: nothing to add.
  const isApp = () => framed || navigator.standalone === true || ['standalone', 'fullscreen', 'minimal-ui'].some(m => matchMedia(`(display-mode: ${m})`).matches) || !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) || /^(file|capacitor|content):$/.test(location.protocol) || /; wv\)/.test(agent);
  let offer = null, added = false; const feet = new Set(), refresh = () => feet.forEach(f => f.draw());
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; });
  addEventListener('appinstalled', () => { offer = null; added = true; refresh(); });

  class Foot extends HTMLElement {
    connectedCallback() { if (!this.shadowRoot) { const s = new CSSStyleSheet(); s.replaceSync(CSS); this.attachShadow({ mode: 'open' }).adoptedStyleSheets = [s]; } feet.add(this); this.draw(); }
    disconnectedCallback() { feet.delete(this); }
    static get observedAttributes() { return ['lang']; }
    attributeChangedCallback() { if (this.shadowRoot) this.draw(); }
    get words() { return TEXT[String(this.getAttribute('lang') || document.documentElement.lang || 'tr').slice(0, 2)] || TEXT.en; }
    draw() {
      const t = this.words, kids = [];
      if (added) kids.push(el('p', { className: 'by', textContent: t.done }));
      else if (!this.hasAttribute('credit') && !isApp()) { const b = el('button', { type: 'button', className: 'add', innerHTML: ICON }, t.add); b.onclick = () => this.add(); kids.push(b); }
      kids.push(el('p', { className: 'by' }, t.by + ' ', 'kids' in conf || this.hasAttribute('kids') ? el('b', { textContent: 'LT Digital' }) : el('a', { href: HOME, target: '_blank', rel: 'noopener', textContent: 'LT Digital' })));
      this.shadowRoot.replaceChildren(...kids);
    }
    async add() {
      if (offer) { const mine = offer; offer = null; try { await mine.prompt(); await mine.userChoice; return; } catch (e) { /* the steps below still work */ } }
      const t = this.words, d = el('dialog', {}, el('h2', { textContent: t.title }), el('ol', {}, ...t[device].map(step => el('li', {}, ...step.map(x => Array.isArray(x) ? el('b', { textContent: x[0] }) : x)))), el('button', { type: 'button', textContent: t.close, onclick: () => d.close() }));
      d.setAttribute('aria-label', t.title); d.onclick = e => { if (e.target === d) d.close(); }; d.onclose = () => d.remove();
      this.shadowRoot.append(d); d.showModal();
    }
  }
  if (window.customElements && !customElements.get('lt-foot')) customElements.define('lt-foot', Foot);
  new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
})();
