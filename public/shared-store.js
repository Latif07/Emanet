// Files shared from other apps, waiting on this phone. Used by the page and by sw.js.
(() => {
  const NAME = 'emanet-paylasilan', KEEP = 24 * 3600e3;
  const open = () => caches.open(NAME);
  self.sharedStore = {
    async put(files) {
      const box = await open(), at = Date.now(), keys = files.map((_, i) => `/paylasilan/${at}-${String(i).padStart(4, '0')}`);
      try {
        for (const [i, f] of files.entries()) await box.put(keys[i], new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name), 'x-at': String(at) } }));
      } catch (e) { for (const k of keys) await box.delete(k); throw e; }   // all or nothing
    },
    /** [{ key, file }] in the order they came; anything older than a day is deleted. */
    async list() {
      if (!self.caches || !await caches.has(NAME)) return [];
      const box = await open(), out = [];
      for (const req of await box.keys()) {
        const r = await box.match(req), at = +r.headers.get('x-at');
        if (!(Date.now() - at < KEEP)) { await box.delete(req); continue; }
        const type = r.headers.get('content-type');
        out.push({ key: new URL(req.url).pathname, file: new File([await r.blob()], decodeURIComponent(r.headers.get('x-name')), { type }) });
      }
      return out.sort((a, b) => (a.key < b.key ? -1 : 1));
    },
    remove: async (key) => (await open()).delete(key),
    clear: async () => { if (self.caches) await caches.delete(NAME); },
  };
})();
