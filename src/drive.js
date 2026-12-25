import { fail, orgOf, seal, unseal } from './util.js';

// Yalnızca drive.file: uygulama sadece kendi oluşturduğu dosya ve klasörleri görür.
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER = 'application/vnd.google-apps.folder';

const bases = (env) => ({
  auth: env.GOOGLE_AUTH_BASE || 'https://accounts.google.com',
  token: env.GOOGLE_TOKEN_BASE || 'https://oauth2.googleapis.com',
  api: env.GOOGLE_API_BASE || 'https://www.googleapis.com',
});

export const getSetting = async (env, k) => (await env.DB.prepare('SELECT v FROM org_settings WHERE org_id=? AND k=?').bind(orgOf(env), k).first())?.v ?? null;
export const setSetting = (env, k, v) =>
  env.DB.prepare('INSERT INTO org_settings(org_id,k,v) VALUES(?1,?2,?3) ON CONFLICT(org_id,k) DO UPDATE SET v=?3').bind(orgOf(env), k, v).run();

export const redirectUri = (url) => `${url.origin}/api/google/callback`;

export function authUrl(env, url, state) {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(url), response_type: 'code',
    scope: SCOPE, access_type: 'offline', prompt: 'consent', state,
  });
  return `${bases(env).auth}/o/oauth2/v2/auth?${q}`;
}

async function tokenCall(env, params) {
  const r = await fetch(`${bases(env).token}/token`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (data.error === 'invalid_grant') fail(409, 'Google bağlantısı geçersiz olmuş. Yönetim sayfasından yeniden bağlayın.', { code: 'google' });
    fail(502, 'Google şu an yanıt vermiyor. Biraz sonra tekrar deneyin.');
  }
  return data;
}

export async function connect(env, url, code) {
  const t = await tokenCall(env, { grant_type: 'authorization_code', code, redirect_uri: redirectUri(url) });
  if (!t.refresh_token) fail(502, 'Google kalıcı izin vermedi. Tekrar bağlamayı deneyin.');
  if (!String(t.scope || '').split(' ').includes(SCOPE)) fail(400, 'Drive izni işaretlenmemiş. Tekrar bağlayıp Drive kutusunu işaretleyin.');
  const about = await fetch(`${bases(env).api}/drive/v3/about?fields=user(emailAddress)`, { headers: { authorization: `Bearer ${t.access_token}` } });
  if (!about.ok) fail(502, 'Google Drive açılamadı. Google projesinde Drive API açık mı?');
  const email = (await about.json()).user?.emailAddress || '';
  // One Google account for one organisation: its holder could otherwise open the other one's files.
  if (email && await env.DB.prepare("SELECT 1 FROM org_settings WHERE k='google_email' AND v=? AND org_id<>?").bind(email, orgOf(env)).first()) {
    fail(409, 'Bu Google hesabı başka bir kurumda kullanılıyor. Kurumunuzun kendi hesabını bağlayın.');
  }
  const old = await getSetting(env, 'google_email');
  // Farklı hesap bağlanırsa eski klasör kimlikleri geçersizdir.
  if (old && old !== email) await env.DB.batch([
    env.DB.prepare("DELETE FROM org_settings WHERE org_id=? AND k LIKE 'folder:%'").bind(orgOf(env)),
    env.DB.prepare("UPDATE files SET drive_session=NULL WHERE org_id=? AND status='uploading'").bind(orgOf(env)),
  ]);
  await setSetting(env, 'google_refresh', await seal(env.APP_SECRET, t.refresh_token));
  await setSetting(env, 'google_access', await seal(env.APP_SECRET, JSON.stringify({ t: t.access_token, exp: Date.now() + (t.expires_in - 120) * 1000 })));
  await setSetting(env, 'google_email', email);
  return email;
}

async function accessToken(env) {
  const cached = await getSetting(env, 'google_access');
  if (cached) {
    const c = JSON.parse(await unseal(env.APP_SECRET, cached));
    if (c.exp > Date.now()) return c.t;
  }
  const sealed = await getSetting(env, 'google_refresh');
  if (!sealed) fail(409, 'Google Drive henüz bağlı değil. Önce Yönetim sayfasından bağlayın.', { code: 'google' });
  const t = await tokenCall(env, { grant_type: 'refresh_token', refresh_token: await unseal(env.APP_SECRET, sealed) });
  await setSetting(env, 'google_access', await seal(env.APP_SECRET, JSON.stringify({ t: t.access_token, exp: Date.now() + (t.expires_in - 120) * 1000 })));
  return t.access_token;
}

export async function api(env, path, init = {}) {
  const token = await accessToken(env);
  return fetch(bases(env).api + path, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` } });
}

async function driveError(r) {
  const body = await r.text();
  console.error('drive', r.status, body.slice(0, 500));
  if (body.includes('storageQuotaExceeded')) fail(507, 'Google Drive dolu. Yer açıp tekrar deneyin.');
  if (r.status === 429 || body.includes('ateLimitExceeded')) fail(503, 'Google yoğun. Biraz sonra tekrar deneyin.');
  fail(502, 'Google Drive işlemi tamamlanamadı. Tekrar deneyin.');
}

async function folder(env, key, name, parent) {
  const saved = await getSetting(env, 'folder:' + key);
  if (saved) {
    const r = await api(env, `/drive/v3/files/${saved}?fields=id,trashed`);
    if (r.ok) { if (!(await r.json()).trashed) return saved; } else if (r.status !== 404) await driveError(r);
  }
  const r = await api(env, '/drive/v3/files?fields=id', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }),
  });
  if (!r.ok) await driveError(r);
  const { id } = await r.json();
  await setSetting(env, 'folder:' + key, id);
  return id;
}

export const connected = async (env) => !!await getSetting(env, 'google_refresh');

/** Bytes left in the Drive account, or null when the account has no limit. */
export async function freeSpace(env) {
  const r = await api(env, '/drive/v3/about?fields=storageQuota(limit,usage)');
  if (!r.ok) await driveError(r);
  const q = (await r.json()).storageQuota;
  return q?.limit ? Math.max(0, q.limit - (q.usage || 0)) : null;
}

const waitingFolder = async (env) => folder(env, 'waiting', 'Bekleyen', await folder(env, 'root', 'Emanet'));

/**
 * Opens a resumable upload into "Emanet / Bekleyen". The browser sends the bytes straight to Google, so the
 * session is created with its Origin (Google then answers CORS for it). The URL carries no OAuth token.
 */
export async function startUpload(env, file, origin, description) {
  const parent = await waitingFolder(env);
  const r = await api(env, '/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': file.mime, 'x-upload-content-length': String(file.size), origin },
    body: JSON.stringify({ name: file.name, parents: [parent], description, appProperties: { emanetId: file.id } }),
  });
  if (!r.ok) await driveError(r);
  return { url: r.headers.get('location') || fail(502, 'Google yükleme adresi vermedi.'), parent };
}

/** Asks Google how far a session got: {done, driveId} | {done: false, offset} | {lost}. */
export async function sessionStatus(session, size) {
  const r = await fetch(session, { method: 'PUT', headers: { 'content-range': `bytes */${size}`, 'content-length': '0' } });
  if (r.status === 200 || r.status === 201) return { done: true, driveId: (await r.json()).id };
  if (r.status === 308) {
    await r.body?.cancel();
    const m = /-(\d+)$/.exec(r.headers.get('range') || '');
    return { done: false, offset: m ? +m[1] + 1 : 0 };
  }
  if (r.status === 404 || r.status === 410) { await r.body?.cancel(); return { lost: true }; }
  return driveError(r);
}
export async function cancelSession(session) {
  const r = await fetch(session, { method: 'DELETE' });
  await r.body?.cancel();
}

/** Finds a finished upload of this record by the mark the server put on it (session URL already gone). */
export async function findUpload(env, file) {
  if (!file.drive_parent) return null;
  const q = `appProperties has { key='emanetId' and value='${file.id}' } and '${file.drive_parent}' in parents and trashed=false`;
  const r = await api(env, '/drive/v3/files?' + new URLSearchParams({ q, fields: 'files(id)', pageSize: '1' }));
  if (!r.ok) await driveError(r);
  return (await r.json()).files?.[0]?.id ?? null;
}

export async function metadata(env, driveId) {
  const r = await api(env, `/drive/v3/files/${driveId}?fields=id,size,parents,trashed,appProperties`);
  if (r.status === 404) { await r.body?.cancel(); return null; }
  if (!r.ok) await driveError(r);
  return r.json();
}

/** Moves a waiting file to "Emanet / year / unit". Safe to repeat. */
export async function archive(env, file, unitName, description) {
  const meta = await metadata(env, file.drive_id);
  if (!meta || meta.trashed) fail(410, "Dosya Drive'daki Bekleyen klasöründen silinmiş. Geri çevirip yeniden yükletin.");
  if (Number(meta.size) !== file.size) fail(409, "Dosya Drive'da değiştirilmiş görünüyor. Geri çevirip yeniden yükletin.");
  const year = file.event_date.slice(0, 4);
  const root = await folder(env, 'root', 'Emanet');
  const y = await folder(env, year, year, root);
  const u = await folder(env, `${year}:${file.unit_id}`, unitName, y);
  const q = new URLSearchParams({ fields: 'id' });
  if (!meta.parents?.includes(u)) { q.set('addParents', u); q.set('removeParents', (meta.parents || []).join(',')); }
  const r = await api(env, `/drive/v3/files/${file.drive_id}?${q}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ description }),
  });
  if (!r.ok) await driveError(r);
}

export async function setTrashed(env, driveId, trashed) {
  const r = await api(env, `/drive/v3/files/${driveId}?fields=id`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trashed }),
  });
  if (r.status === 404) return false;
  if (!r.ok) await driveError(r);
  return true;
}
