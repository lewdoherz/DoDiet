import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { openDatabase, owner, setPassword, verify } from '../lib/db.js';
import { diary } from '../lib/diary.js';
import { createApp } from '../server.js';
import { shift, validDay, monday } from '../public/shared.js';

const password = randomBytes(16).toString('hex');
const day = '2024-02-29';
const custom = { name:"Oats & fruit", base:250, kcal:300, protein:9, carbs:48, fat:8 };
const log = { day, meal:'Lunch', amount:1.5, unit:1, foodId:'c1', foodRevision:1 };
const run = (db, path, method='GET', data) => diary(db, method, new URL('/api/' + path, 'http://local'), data);

async function start(db) {
  const server = createApp(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let cookie,nonce='';
  async function call(path, method='GET', body, headers={}) {
    const res = await fetch(origin + '/api/' + path,{
      method, headers:{'Content-Type':'application/json', Origin:origin, Cookie:cookie || '', 'X-DoDiet-Session':nonce,...headers},
      body: body ? JSON.stringify(body) : undefined
    });
    const next = res.headers.get('set-cookie');
    if (next) cookie = next.split(';')[0];
    const json=await res.json();
    if(json.nonce) nonce=json.nonce;
    return {status:res.status, cookie:next,json};
  }
  return {call, close:async () => { server.close(); await once(server,'close'); }};
}

test('production requires TLS origin and a pre-provisioned owner', async () => {
  const db = openDatabase(':memory:');
  assert.throws(()=>createApp(db,{production:true}),/ORIGIN/);
  assert.throws(()=>createApp(db,{origin:'http://diary.example.com'}),/HTTPS/);
  assert.throws(()=>createApp(db,{origin:'https://diary.example.com'}),/password/);
  db.close();
});
test('local setup, session boundaries, request validation and logout', async t => {
  const db = openDatabase(':memory:');
  const {call, close} = await start(db);
  t.after(async () => { await close(); db.close(); });
  assert.equal((await call('session')).json.setup,true);
  for (const path of ['diary?day='+day,'foods','targets','trends?end='+day,'recipes','repeats','profile','copy'])
    assert.equal((await call(path)).status,401);
  for (const path of ['recipes','repeats','repeats/1/decide','copy'])
    assert.equal((await call(path,'POST',{})).status,401);
  assert.equal((await call('setup','POST',{password},{Origin:'https://third.example'})).status,403);
  assert.equal((await call('setup','POST',{password:'short'})).status,400);
  const first = await call('setup','POST',{password});
  assert.match(first.cookie,/HttpOnly; SameSite=Strict/);
  assert.equal((await call('setup','POST',{password})).status,403);
  assert.equal((await call('foods','POST',custom,{Origin:'null'})).status,403);
  assert.equal((await call('foods','POST',custom,{'Content-Type':'text/plain'})).status,415);
  assert.equal((await call('foods','POST',custom)).json.id,'c1');
  assert.equal((await call('entries','POST',log)).status,200);
  assert.equal((await call('diary?day='+day)).json.totals.kcal,450);
  assert.equal((await call('logout','POST',{})).status,200);
  assert.equal((await call('foods','GET',null,{Cookie:first.cookie.split(';')[0]})).status,401);
  assert.equal((await call('login','POST',{password:'wrong'})).status,401);
  const next = await call('login','POST',{password});
  assert.equal(next.status,200);
  assert.notEqual(first.cookie,next.cookie);
  assert.equal((await call('foods','POST',{name:'x'.repeat(9000)})).status,413);
});
test('throttles repeated unsuccessful sign-ins', async t => {
  const db = openDatabase(':memory:');
  const {call,close} = await start(db);
  t.after(async () => {await close();db.close();});
  for(let i=0;i<6;i++) assert.equal((await call('login','POST',{})).status,401);
  assert.equal((await call('login','POST',{})).status,429);
});
test('date keys, valid USDA portions, and calendar boundaries', () => {
  assert.equal(shift(day,1),'2024-03-01');
  assert.equal(monday('2025-01-01'),'2024-12-30');
  for (const d of ['2024-02-30','2023-02-29','2024-01-1','2024-05-01Z',null]) assert.equal(validDay(d),false);
  const catalog = JSON.parse(gunzipSync(readFileSync(new URL('../lib/foods.json.gz',import.meta.url))));
  assert.equal(new Set(catalog.map(r=>r[0])).size,7793);
  assert.ok(catalog.every(row => row.slice(2,6).every(n=>Number.isFinite(n)&&n>=0) && row[6].every(u=>u[1]>0)));
  const db = openDatabase(':memory:');
  const banana = run(db,'foods?q=bananas')[0];
  assert.equal(banana.id,'173944');
  const unit = banana.units.findIndex(([label])=>label.startsWith('medium'));
  run(db,'entries','POST',{day,meal:'Snacks',foodId:banana.id,amount:1,unit});
  const { totals } = run(db,'diary?day='+day);
  assert.equal(totals.kcal,105.02);
  assert.equal(totals.carbs,22.8 * 118 / 100);
  assert.equal(run(db,'foods?filter=recent')[0].id,banana.id);
  assert.equal(run(db,'foods?q=chicken+breast')[0].id,'171477');
  db.close();
});
test('invalid inputs, dated edits, immutable food history, trends and deletion', () => {
  const db = openDatabase(':memory:');
  const food = run(db,'foods','POST',custom);
  assert.throws(()=>run(db,'targets','PUT',{...custom,protein:0}));
  for(const bad of [{meal:'Other'},{amount:-1},{amount:1e99},{unit:9},{amount:'2'},{foodId:'5x'},{day:'2024-04-31'}])
    assert.throws(()=>run(db,'entries','POST',{...log,...bad}), e=>e.status===400);
  const {id} = run(db,'entries','POST',log);
  const path = 'entries/'+id;
  run(db,'foods/1','PUT',{...food,kcal:100});
  assert.throws(()=>run(db,'entries','POST',log),e=>e.status===409);
  run(db,'foods/1','DELETE',{revision:2});
  assert.equal(run(db,'foods?filter=custom').length,0);
  assert.equal(run(db,'diary?day='+day).totals.kcal,450);
  run(db,path,'PUT',{...log, amount:125, unit:0, meal:'Breakfast',day:'2024-03-01',revision:1});
  assert.throws(()=>run(db,path,'DELETE',{revision:1}), e=>e.status===409);
  assert.equal(run(db,'diary?day='+day).totals.kcal,0);
  const trends = run(db,'trends?end=2024-03-02&days=30');
  assert.equal(trends.days.length,30);
  assert.equal(trends.days.at(-2).kcal,150);
  assert.equal(trends.days.filter(d=>d.count).length,1);
  run(db,path,'DELETE',{revision:2});
  assert.equal(run(db,'trends?end=2024-03-02').days.at(-2).count,0);
  db.close();
});

test('restart and online snapshot restore, including password, foods, targets and latest WAL entries', async t => {
  const dir = mkdtempSync(join(tmpdir(),'dodiet-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const filename = join(dir,'diary.sqlite');
  let db = openDatabase(filename);
  await setPassword(db,password);
  run(db,'foods','POST',custom);
  run(db,'targets','PUT',{kcal:2500,protein:130,carbs:300,fat:80});
  db.close();
  db = openDatabase(filename);
  assert.ok(await verify(owner(db),password));
  run(db,'entries','POST',log);
  const snapshot = join(dir,'copy.sqlite');
  const dest = join(dir,'restored');
  function script(data,...args) {
    return spawnSync(process.execPath,['scripts/snapshot.js',...args],{encoding:'utf8',env:{...process.env,DODIET_DATA:data}});
  }
  assert.equal(script(dir,'backup',snapshot).status,0);
  assert.equal(script(dir,'backup',snapshot).status,1);
  if (process.env.TEST_AGE) {
    const key = join(dir,'temp.key');
    const encrypted = join(dir,'data.age');
    const decrypted = join(dir,'decrypted.sqlite');
    const age = (cmd,...args) => {
      const res = spawnSync(cmd,args,{encoding:'utf8',windowsHide:true});
      assert.equal(res.status,0);
      return res.stdout.trim();
    };
    age('age-keygen','-o',key);
    const recipient = age('age-keygen','-y',key);
    assert.equal(script(dir,'backup',encrypted,recipient).status,0);
    age('age','-d','-i',key,'-o',decrypted,encrypted);
    assert.deepEqual(readFileSync(snapshot),readFileSync(decrypted));
    t.diagnostic('age encrypted round-trip checked');
  }
  db.close();
  const bad = join(dir,'invalid.sqlite');
  writeFileSync(bad,'broken');
  assert.equal(script(dest,'restore',bad).status,1);
  assert.equal(script(dest,'restore',snapshot).status,0);
  assert.equal(script(dest,'restore',snapshot).status,1);
  db = openDatabase(join(dest,'diary.sqlite'));
  assert.ok(await verify(owner(db),password));
  assert.equal(run(db,'foods?filter=custom')[0].name,custom.name);
  assert.equal(run(db,'targets').kcal,2500);
  assert.equal(run(db,'diary?day='+day).totals.kcal,450);
  db.close();
});
