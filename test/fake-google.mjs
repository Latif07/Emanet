// Google'ın kullandığımız uçlarının yerel taklidi. Yalnızca test içindir.
import http from 'node:http';
import { createHash } from 'node:crypto';
export const g = { files: new Map(), sessions: new Map(), dropNext: 0, loseNext: false, maxChunk: 0, puts: 0, revoke: false };
let n = 0;
export const server = http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x'), send = (c, d, h = {}) => { s.writeHead(c, { 'content-type': 'application/json', ...h }); s.end(d ? JSON.stringify(d) : undefined); };
  const chunks = []; q.on('data', (c) => chunks.push(c)); q.on('end', () => {
    const buf = Buffer.concat(chunks), js = () => JSON.parse(buf.toString());
    if (u.pathname === '/token') { const p = new URLSearchParams(buf.toString()); return g.revoke ? send(400, { error: 'invalid_grant' }) : send(200, { access_token: 'at', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file', ...(p.get('code') ? { refresh_token: 'rt' } : {}) }); }
    if (u.pathname === '/drive/v3/about') return send(200, { user: { emailAddress: 'cami@example.org' } });
    if (u.pathname === '/upload/drive/v3/files') { const id = 's' + ++n; g.sessions.set(id, { meta: js(), size: +q.headers['x-upload-content-length'], got: 0, hash: createHash('sha256'), data: [] }); return send(200, null, { location: `http://127.0.0.1:9911/sess/${id}` }); }
    let m = /^\/sess\/(\w+)$/.exec(u.pathname);
    if (m) {
      const x = g.sessions.get(m[1]); if (!x || g.loseNext) { g.loseNext = false; g.sessions.delete(m[1]); return send(404, {}); }
      const r = /bytes (\d+)-(\d+)\/(\d+)/.exec(q.headers['content-range']);
      if (r) { g.puts++; if (+r[1] !== x.got || buf.length !== r[2] - r[1] + 1) return send(400, { bad: 1 }); g.maxChunk = Math.max(g.maxChunk, buf.length); x.got += buf.length; x.hash.update(buf); if (x.size < 5e7) x.data.push(buf); if (g.dropNext-- > 0) return q.socket.destroy(); }
      if (x.got === x.size) { x.id ||= 'd' + ++n; if (!g.files.has(x.id)) g.files.set(x.id, { ...x.meta, id: x.id, size: x.size, sha: x.hash.digest('hex'), data: Buffer.concat(x.data) }); return send(200, { id: x.id }); }
      return send(308, null, x.got ? { range: `bytes=0-${x.got - 1}` } : {});
    }
    if (u.pathname === '/drive/v3/files') { const id = 'f' + ++n; g.files.set(id, { ...js(), id }); return send(200, { id }); }
    m = /^\/drive\/v3\/files\/(\w+)$/.exec(u.pathname); const f = m && g.files.get(m[1]); if (!f) return send(404, {});
    if (q.method === 'DELETE') { g.files.delete(f.id); s.writeHead(204); return s.end(); }
    if (q.method === 'PATCH') {
      const drop = (u.searchParams.get('removeParents') || '').split(','), add = u.searchParams.get('addParents');
      Object.assign(f, js()); if (f.parents) f.parents = f.parents.filter((p) => !drop.includes(p)); if (add) (f.parents ||= []).push(add);
      return send(200, { id: f.id });
    }
    if (u.searchParams.get('alt')) { const r = /bytes=(\d+)-(\d+)/.exec(q.headers.range || ''); s.writeHead(r ? 206 : 200); return s.end(r ? f.data.subarray(+r[1], +r[2] + 1) : f.data); }
    send(200, { id: f.id, trashed: !!f.trashed, parents: f.parents });
  });
});
