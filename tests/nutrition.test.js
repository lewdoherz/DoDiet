import {legacy} from './legacy.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createApp } from '../server.js';
import { openDatabase, setPassword, verify, owner } from '../lib/db.js';
import { diary } from '../lib/diary.js';
import { fromLabel, productLookup } from '../lib/products.js';
import { barcode, portion, sum } from '../public/shared.js';
import { decode } from '../public/zxing.js';
import { frame } from './bars.js';

const day='2025-04-05', code='012345678905';
const values={kcal:110,protein:10,carbs:4,fat:6};
const food={name:'Label food',base:50,...values,micros:{iron:1.25,b12:0,sodium:200},barcode:code};
const log={day,meal:'Dinner',foodId:'c1',foodRevision:1,unit:1,amount:2};
const run=(db,path,method='GET',body)=>diary(db,method,new URL('/api/'+path,'https://example.test'),body);
const sample={code:'0'+code,product_name:'Food',brands:'Sample',serving_size:'50 g',serving_quantity:50,
  nutriments:{'energy-kj_100g':920.48,proteins_100g:20,carbohydrates_100g:8,fat_100g:12,iron_100g:0.0025,
    iron_unit:'mg',sodium_100g:0.4,sodium_unit:'mg','vitamin-b12_100g':0,'vitamin-d_100g':0.000005,
    zinc_100g:0.001,zinc_modifier:'<',calcium_100g:null}};

test('camera decoder reads EAN-13, EAN-8 and UPC-A pixels, preserving zeros and rejecting a bad check digit',()=>{
  for(const c of ['4006381333931','96385074',code]){
    const hit=decode(frame(c));
    assert.equal(barcode(hit.rawValue,hit.format),c);
  }
  assert.equal(decode(frame('4006381333932')),null);
  assert.equal(barcode('04252614','upc_e'),'042100005264');
  assert.equal(barcode('0 12345-67890 5'),code);
  for(const bad of [12345678905,'00000000','123','012345678906','01234567890X']) assert.equal(barcode(bad),null);
});
test('normalized OFF mass to mg and µg, kJ, serving size, volume, explicit zero and unknown',()=>{
  const item=fromLabel(sample,code);
  assert.deepEqual(item.micros,{...food.micros,d:2.5});
  for(const k in values) assert.equal(item[k],values[k]);
  const drink=fromLabel({...sample,serving_quantity:250,serving_size:'250 ml',serving_quantity_unit:'ml'},code);
  assert.equal(drink.measure,'ml');
  assert.equal(drink.micros.d,12.5);
  assert.equal(fromLabel({code},code).protein,undefined);
  assert.throws(()=>fromLabel({...sample,code:'4006381333931'},code));
});
test('lookups require an authenticated POST, check private foods before OFF and never send diary data',async t=>{
  const db=openDatabase(':memory:');
  let calls=0;
  const products=productLookup(db,async(url,opts)=>{
    calls++;
    assert.equal(new URL(url).pathname,'/api/v2/product/'+code);
    assert.deepEqual(Object.keys(opts.headers),['Accept','User-Agent']);
    return Response.json({status:1,product:sample});
  });
  const server=createApp(db,{products}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();db.close();});
  const origin='http://127.0.0.1:'+server.address().port;
  const headers={Origin:origin,'Content-Type':'application/json'};
  const post=(path,data)=>fetch(origin+'/api/'+path,{headers,body:JSON.stringify(data),method:'POST'});
  assert.equal((await post('barcode',{code,external:true})).status,401);
  const auth=await post('setup',{password:randomBytes(20).toString('hex')});
  headers['X-DoDiet-Session']=(await auth.json()).nonce;
  headers.Cookie=auth.headers.get('set-cookie').split(';')[0];
  assert.equal((await post('barcode',{code:'123',external:true})).status,400);
  assert.equal((await (await post('barcode',{code})).json()).kind,'local-miss');
  assert.equal(calls,0);
  const item=await (await post('barcode',{code,external:true})).json();
  assert.equal(item.kind,'label');
  await products({code:'0'+code,external:true});
  assert.equal(calls,1);
  assert.equal((await post('foods',item.food)).status,200);
  assert.equal((await post('foods',{...food,barcode:'0'+code})).status,409);
  assert.equal((await products({code:'00'+code,external:true})).kind,'saved');
  assert.equal(calls,1);
});
test('unknown products, in-flight coalescing, bounded reads, failures and timeouts',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  let calls=0;
  const unknown=productLookup(db,async()=>{calls++;return Response.json({status:0},{status:404});});
  const request={code,external:true};
  const pair=await Promise.all([unknown(request),unknown(request)]);
  assert.equal(calls,1);
  assert.equal(pair[0].kind,'unknown');
  for(const f of [()=>{throw new Error('offline');},()=>new Response('bad'),()=>new Response('',{status:503})])
    await assert.rejects(productLookup(db,f)(request),e=>e.status===503);
  const lookup=productLookup(db,async()=>new Response('',{status:500}));
  for(let i=0;i<12;i++) await assert.rejects(lookup(request),e=>e.status===503);
  await assert.rejects(lookup(request),e=>e.status===429);
});
test('USDA values, coverage, goals and immutable nutrition when portion, meal or food changes',t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const banana=run(db,'foods?q=banana')[0];
  assert.equal(banana.micros.potassium,358);
  assert.equal(banana.micros.c,8.7);
  assert.equal(banana.micros.b12,0);
  assert.equal(portion(banana,50,0).micros.potassium,179);
  const target={...values,micros:{b12:2.4,iron:10}};
  run(db,'targets','PUT',target);
  assert.deepEqual(run(db,'targets','PUT',values).micros,target.micros);
  assert.throws(()=>run(db,'targets','PUT',{...values,micros:{iron:0}}));
  for(const invalid of [{iron:-1},{b12:'3'},{unknown:12},{c:null},[]])
    assert.throws(()=>run(db,'foods','POST',{...food,micros:invalid}));
  const first=run(db,'foods','POST',food);
  run(db,'entries','POST',log);
  run(db,'foods/1','PUT',{...first,micros:{iron:44}});
  run(db,'entries/1','PUT',{...log,amount:75,unit:0,meal:'Snacks',revision:1});
  const other=run(db,'foods','POST',{name:'No data',base:250,measure:'ml',...values});
  assert.deepEqual(other.units,[['ml',1],['serving',250]]);
  run(db,'entries','POST',{...log,foodId:other.id});
  const view=run(db,'diary?day='+day);
  assert.equal(view.entries[0].food.micros.iron,1.25);
  assert.deepEqual(view.totals.micros,{iron:1.875,b12:0,sodium:300});
  assert.equal(view.totals.reported.iron,1);
  assert.equal(view.totals.micros.d,undefined);
  assert.equal(run(db,'trends?end='+day).days.at(-1).micros.iron,1.875);
  assert.deepEqual(sum([]).micros,{});
});
test('a v1 snapshot restores without rewriting old food records or previous entry nutrients',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dodiet-v1-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'diary.sqlite'), snapshot=join(dir,'legacy.sqlite'), dest=join(dir,'restored');
  let db=openDatabase(path);
  const password=randomBytes(16).toString('hex');
  await setPassword(db,password);
  legacy(db);
  db.exec('DROP TRIGGER remove_time; DROP TABLE journal; DROP TABLE entry_times; DROP TABLE favorites; DROP TABLE dashboard; DROP TABLE target_log;');
  db.exec('ALTER TABLE targets DROP COLUMN ratios; DROP TABLE recipes; DROP TABLE repeats; DROP TABLE decisions; DROP TABLE copies; DROP TABLE profile;');
  db.exec('DROP INDEX foods_gtin; ALTER TABLE foods DROP COLUMN gtin; ALTER TABLE foods DROP COLUMN barcode; ALTER TABLE foods DROP COLUMN source; ALTER TABLE foods DROP COLUMN measure; ALTER TABLE foods DROP COLUMN micros; ALTER TABLE targets DROP COLUMN micros; PRAGMA user_version=1;');
  db.exec("INSERT INTO foods (name,base,kcal,protein,carbs,fat) VALUES('Old food',50,110,10,4,6);UPDATE targets SET kcal=2350");
  const old=JSON.stringify({id:'c1',...values,name:'Old food',base:50,units:[['g',1],['serving',50]],revision:1});
  db.prepare("INSERT INTO entries(day,meal,foodId,snapshot,amount,unit) VALUES(?,'Dinner','c1',?,2,1)").run(day,old);
  const script=(action,where)=>execFileSync(process.execPath,['scripts/snapshot.js',action,snapshot],{env:{...process.env,DODIET_DATA:where}});
  script('backup',dir);
  db.close();
  script('restore',dest);
  for (const file of [path,join(dest,'diary.sqlite')]) {
    db=openDatabase(file);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,9);
    assert.equal(db.prepare('SELECT snapshot FROM entries').get().snapshot,old);
    assert.ok(await verify(owner(db),password));
    assert.equal(run(db,'targets').kcal,2350);
    assert.equal(run(db,'foods?filter=custom')[0].name,'Old food');
    assert.equal(run(db,'diary?day='+day).totals.kcal,220);
    assert.deepEqual(run(db,'diary?day='+day).totals.micros,{});
    db.close();
  }
});
