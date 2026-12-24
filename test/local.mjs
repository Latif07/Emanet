// Runs the Worker inside Node (node:sqlite in place of D1) so that its coverage can be measured.
// Test only. `npm run test:e2e` still runs the same tests against the real Cloudflare runtime (wrangler).
import http from 'node:http';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const value = (v) => v instanceof ArrayBuffer ? new Uint8Array(v) : typeof v === 'boolean' ? +v : v;

/** The part of the D1 API the Worker uses. */
export function d1(db) {
  const statement = (sql, args = []) => ({
    bind: (...a) => statement(sql, a.map(value)),
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args), meta: {} }; },
    async run() { return { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
    execute() {
      const s = db.prepare(sql);
      return s.columns().length ? { results: s.all(...args), meta: { changes: 0 } } : { results: [], meta: { changes: Number(s.run(...args).changes) } };
    },
  });
  return {
    prepare: (sql) => statement(sql),
    async batch(list) {
      db.exec('BEGIN');
      try { const out = list.map((s) => s.execute()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

export const migrations = () => readdirSync(join(ROOT, 'migrations')).sort().map((f) => readFileSync(join(ROOT, 'migrations', f), 'utf8'));
export function openDb(path = ':memory:', migrate = true) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout=5000');
  if (migrate) for (const sql of migrations()) db.exec(sql);
  return db;
}
export const vars = () => JSON.parse(readFileSync(join(ROOT, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '')).vars;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
/** public/ with the headers of public/_headers; `connect` adds the fake Google to the content security policy. */
export function assets(connect = '') {
  const headers = Object.fromEntries(readFileSync(join(ROOT, 'public/_headers'), 'utf8').split('\n').slice(1).filter((l) => l.includes(':'))
    .map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
  headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace('connect-src', `connect-src ${connect}`);
  return {
    async fetch(req) {
      const path = normalize(new URL(req.url).pathname);
      try {
        const file = join(ROOT, 'public', path === '/' ? 'index.html' : path);
        return new Response(readFileSync(file), { headers: { ...headers, 'content-type': TYPES[extname(file)] || 'application/octet-stream' } });
      } catch { return new Response('not found', { status: 404 }); }
    },
  };
}

export function serve(env, port) {
  const server = http.createServer(async (q, s) => {
    const chunks = []; for await (const c of q) chunks.push(c);
    const url = `http://${q.headers.host}${q.url}`;
    let r;
    if (q.url.startsWith('/cdn-cgi/handler/scheduled')) { await worker.scheduled(null, env); r = new Response('ok'); } else {
      r = await worker.fetch(new Request(url, { method: q.method, headers: q.headers, body: ['GET', 'HEAD'].includes(q.method) ? undefined : Buffer.concat(chunks) }), env);
    }
    const headers = {}; r.headers.forEach((v, k) => { headers[k] = v; });
    if (r.headers.getSetCookie().length) headers['set-cookie'] = r.headers.getSetCookie();
    s.writeHead(r.status, headers); s.end(Buffer.from(await r.arrayBuffer()));
  });
  return new Promise((res) => server.listen(port, '127.0.0.1', () => res(server)));
}

// `node test/local.mjs <port> <state dir>` with the variables in the environment
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [port, state] = process.argv.slice(2);
  mkdirSync(state, { recursive: true });
  const given = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(APP_SECRET|SETUP_KEY|GOOGLE_)/.test(k)));
  await serve({ ...vars(), ...given, DB: d1(openDb(join(state, 'db.sqlite'))), ASSETS: assets(process.env.GOOGLE_API_BASE || '') }, +port);
  process.on('SIGTERM', () => process.exit(0)); // a normal exit writes the coverage
}
