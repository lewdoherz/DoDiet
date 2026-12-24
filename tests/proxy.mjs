// End-to-end HTTPS smoke test with an isolated local Caddy process.
// Requires Caddy and OpenSSL on PATH. No machine trust settings are changed.
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:https';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { openDatabase, setPassword } from '../lib/db.js';
import { createApp } from '../server.js';

const dir = mkdtempSync(join(tmpdir(),'dodiet-proxy-'));
const db = openDatabase(':memory:');
const password = randomBytes(16).toString('hex');
await setPassword(db,password);
const probe = createServer().listen(0,'127.0.0.1');
await once(probe,'listening');
const port = probe.address().port;
const origin = 'https://127.0.0.1:' + port;
const app = createApp(db,{production:true,origin}).listen(0,'127.0.0.1');
await once(app,'listening');
probe.close();
let caddy;
try {
  const original = readFileSync(new URL('../deploy/Caddyfile', import.meta.url),'utf8');
  const config = original.replace('diary.example.com {',
    `${origin} {
      bind 127.0.0.1
      tls test.crt test.key`).replace('127.0.0.1:3187','127.0.0.1:'+app.address().port);
  writeFileSync(join(dir,'Caddyfile'),'{\n admin off\n auto_https off\n persist_config off\n}\n'+config);
  const opts = {cwd:dir, windowsHide:true, env:{...process.env, APPDATA:dir,XDG_DATA_HOME:dir,XDG_CONFIG_HOME:dir}};
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout','test.key','-out','test.crt','-days','1',
    '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1'],{...opts,stdio:'ignore'});
  const ca = readFileSync(join(dir,'test.crt'));
  caddy = spawn('caddy',['run','--config','Caddyfile'],opts);
  let logs = '';
  caddy.stderr.on('data', bytes=>logs+=bytes);
  let nonce='';
  const call = (path,data,cookie='') => new Promise((resolve,reject) => {
    const req = request(origin+'/api/'+path,{
      ca,method:data?'POST':'GET',headers:{origin,'X-DoDiet-Session':nonce,'content-type':'application/json',cookie}
    }, res => {
      let body = '';
      res.on('data',bytes=>body+=bytes);
      res.on('end',()=>resolve({code:res.statusCode,headers:res.headers,body}));
    });
    req.on('error',reject);
    req.end(data ? JSON.stringify(data) : undefined);
  });
  for(let n=0; n<50; n++){
    try { await call('session'); break; }
    catch (err) { if (caddy.exitCode != null || n===49) throw new Error(err.message + logs); await delay(100); }
  }
  assert.equal((await call('foods')).code,401);
  assert.equal((await call('setup',{password})).code,403);
  const login = await call('login',{password});
  assert.equal(login.code,200);
  nonce=JSON.parse(login.body).nonce;
  const set = login.headers['set-cookie'][0];
  assert.match(set,/^__Host-dodiet=.*HttpOnly; SameSite=Strict; Secure/);
  const cookie = set.split(';')[0];
  const day = '2026-01-01';
  assert.equal((await call('entries',{day,meal:'Lunch',foodId:'173944',amount:100,unit:0},cookie)).code,200);
  const data = await call('diary?day='+day,null,cookie);
  assert.equal(JSON.parse(data.body).totals.kcal,89);
  assert.equal(data.headers['cache-control'],'no-store');
  assert.ok(data.headers['strict-transport-security']);
  assert.equal((await call('logout',{},cookie)).code,200);
  assert.equal((await call('foods',null,cookie)).code,401);
  console.log('Passed local Caddy TLS, protected APIs, login, secure cookie, add, totals and logout.');
} finally {
  if (caddy?.pid && caddy.exitCode === null) { caddy.kill(); await once(caddy,'exit'); }
  app.close();
  db.close();
  rmSync(dir,{recursive:true,force:true});
}
