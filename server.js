import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Problem, openDatabase, owner, setPassword, verify } from './lib/db.js';
import { diary } from './lib/diary.js';
import { productLookup } from './lib/products.js';
import { exportDiary } from './lib/journal.js';

const types = { html:'text/html', js:'text/javascript', css:'text/css', svg:'image/svg+xml', woff2:'font/woff2', txt:'text/plain', png:'image/png', webmanifest:'application/manifest+json' };
const assets = new Map(['index.html','style.css','app.js','shared.js','icons.svg','mark.svg','dm-sans.woff2','dm-sans-license.txt','lucide-license.txt',
  'manifest.webmanifest','sw.js','icon-192.png','icon-512.png','scanner.js','zxing.js','zxing-license.txt','planner.js','profile.js',
  'metrics.js','tracker.js','insights.js','insights.css']
  .map(name => ['/' + name, { type: types[name.split('.').pop()], bytes: readFileSync(new URL('public/' + name, import.meta.url)) }]));

async function body(req, limit = 8192) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Problem(415, 'JSON required.');
  let size = 0;
  const chunks = [];
  for await (const bytes of req) {
    size += bytes.length;
    if (size > limit) throw new Problem(413, 'Request too large.');
    chunks.push(bytes);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new Problem(400, 'Invalid request.');
}

export function createApp(db, { origin, production = false, products = productLookup(db) } = {}) {
  const secure = !!origin;
  if (production && !origin) throw new Error('DODIET_ORIGIN must be set in production.');
  if (secure && (!origin.startsWith('https://') || new URL(origin).origin !== origin))
    throw new Error('Use a full HTTPS origin without a path or trailing slash.');
  if (secure && !owner(db)) throw new Error('Run node scripts/password.js before starting the service.');
  const sessions = new Map();
  const cookieName = secure ? '__Host-dodiet' : 'dodiet';
  const duration = 7 * 86400;
  const cookie = token => cookieName + '=' + token + '; Max-Age=' + (token ? duration : 0)
    + '; Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '');
  let attempts = [];
  let signingIn = false;

  return http.createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy','camera=(self), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'");
    res.setHeader('Cache-Control', 'no-store');
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    function json(value, status = 200) {
      res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    }
    try {
      const base = origin || 'http://127.0.0.1:' + req.socket.localPort;
      if (req.headers.host !== new URL(base).host || (secure && req.headers['x-forwarded-proto'] !== 'https'))
        throw new Problem(403, 'Unexpected host or protocol.');
      const url = new URL(req.url, base);
      const path = url.pathname;
      const method = req.method;
      if (url.origin !== base) throw new Problem(403, 'Unexpected origin.');
      const asset = assets.get(path === '/' ? '/index.html' : path);
      if (asset && method === 'GET') {
        res.writeHead(200, { 'Content-Type': asset.type });
        return res.end(asset.bytes);
      }
      if (method !== 'GET' && req.headers.origin !== base) throw new Problem(403, 'Unexpected origin.');
      const token = req.headers.cookie?.split(/; */).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
      for (const [key, expires] of sessions) if (expires <= Date.now()) sessions.delete(key);
      if (method === 'GET' && path === '/api/session')
        return json({ signedIn: sessions.has(token), setup: !secure && !owner(db) });
      if (method === 'POST' && (path === '/api/login' || path === '/api/setup')) {
        const { password } = await body(req);
        attempts = attempts.filter(t => Date.now() - t < 60000);
        if (signingIn || attempts.length >= 6) throw new Problem(429, 'Please wait a minute before trying again.');
        signingIn = true;
        attempts.push(Date.now());
        try {
          if (path === '/api/setup') {
            if (secure || owner(db)) throw new Problem(403, 'Setup unavailable.');
            await setPassword(db, password);
          } else if (!await verify(owner(db), password)) throw new Problem(401, 'Incorrect password.');
          attempts = [];
          const next = randomBytes(32).toString('hex');
          sessions.delete(token);
          if (sessions.size >= 20) sessions.delete(sessions.keys().next().value);
          sessions.set(next, Date.now() + duration * 1000);
          res.setHeader('Set-Cookie', cookie(next));
          return json({ signedIn: true });
        } finally { signingIn = false; }
      }
      if (!sessions.has(token)) throw new Problem(401, 'Sign in again to continue.');
      const batch = /^\/api\/(?:recipes|repeats|copy)(\/\d+)?$/.test(path);
      const data = method === 'GET' ? null : await body(req, batch ? 32768 : 8192);
      if (!sessions.has(token) || sessions.get(token) <= Date.now()) throw new Problem(401, 'Session expired.');
      if (method === 'POST' && path === '/api/logout') {
        sessions.delete(token);
        res.setHeader('Set-Cookie', cookie(''));
        return json({ signedIn: false });
      }
      if (method === 'POST' && path === '/api/barcode') {
        const result = await products(data);
        if (!sessions.has(token) || sessions.get(token) <= Date.now()) throw new Problem(401, 'Session expired.');
        return json(result);
      }
      if(method==='GET' && path==='/api/export') {
        const {name,mime,content}=exportDiary(db,url.searchParams);
        res.writeHead(200,{'Content-Type':mime+'; charset=utf-8','Content-Disposition':'attachment; filename="'+name+'"'});
        return res.end(content);
      }
      json(diary(db, method, url, data));
    } catch (error) {
      if (error instanceof Problem) return json({ error: error.message }, error.status);
      console.error('Request failed:', error.code || error.name);
      json({ error: 'Could not process this request. Please try again.' }, 500);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const db = openDatabase();
  const port = Number(process.env.PORT || 3187);
  const origin = process.env.DODIET_ORIGIN;
  const server = createApp(db, { origin, production: process.env.NODE_ENV === 'production' });
  server.listen(port, '127.0.0.1', () => console.log('DoDiet ready at ' + (origin || 'http://127.0.0.1:' + server.address().port)));
  const stop = () => server.close(() => db.close());
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
