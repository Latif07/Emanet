// Only job: take the files sent from the phone's Share menu and keep them on the phone until the app offers to upload them.
// Nothing else is cached or answered here, so the app always comes fresh from the server.
importScripts('/shared-store.js');
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'POST' || url.origin !== self.location.origin || url.pathname !== '/paylas') return;
  e.respondWith((async () => {
    let result = 'hata';
    try {
      const files = (await e.request.formData()).getAll('files').filter((f) => f instanceof File && f.size);
      await self.sharedStore.put(files); result = files.length ? 'tamam' : 'bos';
    } catch { /* unreadable or no room on the phone: the app says so */ }
    return Response.redirect(`/?paylas=${result}`, 303);
  })());
});
