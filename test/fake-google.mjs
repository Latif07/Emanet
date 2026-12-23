// Google'ın kullandığımız uçlarının yerel taklidi. Yalnızca test içindir.
import http from 'node:http';
import { createHash } from 'node:crypto';
export const g = { files: new Map(), sessions: new Map(), dropNext: 0, loseNext: false, loseAt: 0, maxChunk: 0, puts: 0, revoke: false, quota: 15e9, failPatch: false };
export const SECRETS = { access: 'SECRET-ACCESS-TOKEN', refresh: 'SECRET-REFRESH-TOKEN', client: 'SECRET-CLIENT' };
let n = 0;
const view = (f) => ({ id: f.id, size: String(f.size ?? 0), parents: f.parents, trashed: !!f.trashed, appProperties: f.appProperties });
export const server = http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x'), send = (c, d, h = {}) => { s.writeHead(c, { 'content-type': 'application/json', ...h }); s.end(d ? JSON.stringify(d) : undefined); };
  const chunks = []; q.on('data', (c) => chunks.push(c)); q.on('end', () => {
    const buf = Buffer.concat(chunks), js = () => JSON.parse(buf.toString());
    if (u.pathname === '/token') { const p = new URLSearchParams(buf.toString()); return g.revoke ? send(400, { error: 'invalid_grant' }) : send(200, { access_token: SECRETS.access, expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file', ...(p.get('code') ? { refresh_token: SECRETS.refresh } : {}) }); }
    let m = /^\/sess\/(\w+)$/.exec(u.pathname);
    if (m) { // the session URL is its own credential; the browser calls it cross-origin
      const x = g.sessions.get(m[1]);
      const cors = { 'access-control-allow-origin': x?.origin || q.headers.origin || '*', 'access-control-expose-headers': 'Range' };
      if (q.method === 'OPTIONS') return send(204, null, { ...cors, 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': 'content-range, content-type' });
      if (q.method === 'DELETE') { g.sessions.delete(m[1]); return send(499, null, cors); }
      const r = /bytes (\d+)-(\d+)\/(\d+)/.exec(q.headers['content-range']);
      if (!x || g.loseNext || (r && g.loseAt && --g.loseAt === 0)) { g.loseNext = false; g.sessions.delete(m[1]); return send(404, {}, cors); }
      if (r) {
        g.puts++; const last = +r[2] + 1 === x.size;
        if (+r[1] !== x.got || buf.length !== r[2] - r[1] + 1 || +r[3] !== x.size || (!last && buf.length % 262144)) return send(400, { bad: 1 }, cors);
        g.maxChunk = Math.max(g.maxChunk, buf.length); x.got += buf.length; x.hash.update(buf); if (x.size < 5e7) x.data.push(buf);
        if (g.dropNext-- > 0) return q.socket.destroy();
      }
      if (x.got === x.size) {
        if (!x.id) { x.id = 'd' + ++n; g.files.set(x.id, { ...x.meta, id: x.id, size: x.size, sha: x.hash.digest('hex'), data: Buffer.concat(x.data) }); }
        return send(200, { id: x.id }, cors);
      }
      return send(308, null, x.got ? { ...cors, range: `bytes=0-${x.got - 1}` } : cors);
    }
    if (q.headers.authorization !== `Bearer ${SECRETS.access}`) return send(401, {});
    if (u.pathname === '/drive/v3/about') return send(200, { user: { emailAddress: 'cami@example.org' }, storageQuota: { limit: String(g.quota), usage: '0' } });
    if (u.pathname === '/upload/drive/v3/files') { const id = 's' + ++n; g.sessions.set(id, { meta: js(), origin: q.headers.origin, size: +q.headers['x-upload-content-length'], got: 0, hash: createHash('sha256'), data: [] }); return send(200, null, { location: `http://127.0.0.1:9911/sess/${id}` }); }
    if (u.pathname === '/drive/v3/files' && q.method === 'GET') {
      const [, id, parent] = /value='([^']+)' \} and '([^']+)' in parents/.exec(u.searchParams.get('q'));
      return send(200, { files: [...g.files.values()].filter((f) => !f.trashed && f.appProperties?.emanetId === id && f.parents?.includes(parent)).map((f) => ({ id: f.id })) });
    }
    if (u.pathname === '/drive/v3/files') { const id = 'f' + ++n; g.files.set(id, { ...js(), id }); return send(200, { id }); }
    m = /^\/drive\/v3\/files\/(\w+)$/.exec(u.pathname); const f = m && g.files.get(m[1]); if (!f) return send(404, {});
    if (q.method === 'PATCH') {
      if (g.failPatch) return send(500, {});
      const add = u.searchParams.get('addParents'), remove = (u.searchParams.get('removeParents') || '').split(',');
      if (add) f.parents = [...(f.parents || []).filter((p) => !remove.includes(p)), add];
      Object.assign(f, js()); return send(200, { id: f.id });
    }
    if (u.searchParams.get('alt')) { const r = /bytes=(\d+)-(\d+)/.exec(q.headers.range || ''); s.writeHead(r ? 206 : 200); return s.end(r ? f.data.subarray(+r[1], +r[2] + 1) : f.data); }
    send(200, view(f));
  });
});
