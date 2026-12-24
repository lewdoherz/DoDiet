import {seedPhone} from './phone.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase, setPassword, owner, verify, scope } from '../lib/db.js';
import {authenticate,family} from '../lib/accounts.js';
import { diary } from '../lib/diary.js';
import { archiveName, archiveTime, retention, seal, upload, recover } from '../scripts/drive-backup.js';

const job='1234567890abcdef', day=86400000;
const at=Date.parse('2026-01-04T19:00:00Z');
const file=t=>archiveName(job,t);
const sha=data=>createHash('sha256').update(data).digest('hex');
const json=p=>JSON.parse(readFileSync(p,'utf8'));

test('Shanghai midnight, Monday, month boundaries and 7/4/12 rotation',()=>{
  const a=file(Date.parse('2025-08-31T15:59:59Z'));
  const b=file(Date.parse('2025-08-31T16:00:00Z'));
  assert.ok(archiveTime(job,b)>archiveTime(job,a));
  assert.equal(archiveTime(job,'../'+a),null);
  const series=Array.from({length:440},(_,i)=>file(at-i*day));
  const keep=retention(job,[...series,'taxes.age',file(at-2000),'archive.zip']);
  const latestByPeriod=fn=>{
    const found=new Set();
    return series.filter(n=>{
      const k=fn(new Date(archiveTime(job,n)+8*3600000));
      if(found.has(k)) return false;
      found.add(k);
      return true;
    });
  };
  const weekly=latestByPeriod(d=>Math.floor((d.getTime()-4*day)/(7*day)));
  const monthly=latestByPeriod(d=>d.toISOString().slice(0,7));
  assert.deepEqual(keep,new Set([...series.slice(0,7),...weekly.slice(0,4),...monthly.slice(0,12)]));
  const sameDay=file(archiveTime(job,b)+3000);
  assert.deepEqual(retention(job,[a,b,sameDay]),new Set([a,sameDay]));
});

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'dodiet-fixture-'));
  const handles=[];
  t.after(()=>{
    for(const db of handles) if(db.isOpen) db.close();
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const state=join(dir,'job'),spool=join(dir,'sealed');
  for(const d of [state,spool]) mkdirSync(d);
  const records=new Map();
  const remote={
    list:()=>[...records].map(([Path,{id,data}])=>({Path,ID:id,Size:data.length})),
    put:(p,n)=>{assert.ok(!records.has(n));records.set(n,{id:randomBytes(12).toString('hex'),data:readFileSync(p)});},
    get:(n,p)=>writeFileSync(p,records.get(n).data,{flag:'wx'}),
    remove:n=>records.delete(n)
  };
  return {dir,cfg:{job,folderId:'test-only-folder',state,spool},remote,records,handles};
}

test('a bad remote copy blocks rotation, only matching records may be trashed',t=>{
  const {cfg,remote,records}=fixture(t);
  const ledger={job,folderId:cfg.folderId,files:{}};
  const now=Date.now(),data=Buffer.from('age-encryption.org/v1\ntest-only');
  const old=Array.from({length:90},(_,i)=>file(now-(i+1)*day));
  for(const n of old) {
    const id=randomBytes(4).toString('hex');
    records.set(n,{data,id});
    ledger.files[n]={sha256:sha(data),id};
  }
  records.get(old[18]).id='replacement';
  const other=file(now-120*day);
  records.set(other,{id:'never-tracked',data});
  records.set('unrelated.txt',{id:'unrelated',data});
  writeFileSync(join(cfg.state,'ledger.json'),JSON.stringify(ledger));
  const info={name:file(now),sha256:sha(data)};
  writeFileSync(join(cfg.spool,'snapshot.age'),data);
  writeFileSync(join(cfg.spool,'sealed.json'),JSON.stringify(info));
  assert.throws(()=>upload(cfg,{...remote,get:(_,p)=>writeFileSync(p,'bad')}),/checksum/);
  assert.equal(records.size,93);
  assert.equal(readdirSync(cfg.state).length,1);
  assert.throws(()=>upload(cfg,remote),/collision/);
  records.delete(info.name);
  upload(cfg,remote);
  assert.ok(records.size<30);
  for(const name of ['unrelated.txt',other,old[18],info.name]) assert.ok(records.has(name));
  assert.throws(()=>upload(cfg,{...remote,list:()=>[...remote.list(),remote.list()[0]]}),/ambiguous/);
});

test('live WAL to encrypted remote, isolated monthly restore and cleanup',
  {skip:!process.env.TEST_AGE}, async t=>{
  const {dir,cfg,remote,records,handles}=fixture(t);
  const live=join(dir,'live'), key=join(dir,'demo.key');
  cfg.identity=key;
  const exec=args=>execFileSync('age-keygen',args,{stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim();
  exec(['-o',key]);
  cfg.recipient=exec(['-y',key]);
  const db=openDatabase(join(live,'diary.sqlite'));
  handles.push(db);
  const password=randomBytes(24).toString('hex');
  await setPassword(db,password);
  db.exec(`INSERT INTO foods(name,base,kcal,protein,carbs,fat,micros,barcode)
    VALUES('Encrypted test',50,160,12,10,8,'{"b12":0.85}','012345678905');
    UPDATE targets SET micros='{"calcium":900}'`);
  const run=(path,body,method='POST')=>diary(db,method,new URL('/api/'+path,'http://local'),body);
  const recipe=run('recipes',{name:'synthetic meal',yieldG:100,servings:2,items:[{foodId:'c1',foodRevision:1,amount:2,unit:1}]});
  run('profile',{revision:0,units:'metric',age:30,height:180,weight:80,sex:'male',activity:2,adjustment:50},'PUT');
  run('targets',{kcal:2200,ratios:[24,44,32]},'PUT');
  run('repeats',{name:'Lunch break',start:'2025-01-01',meal:'Lunch',weekdays:[3],active:true,
    items:[{foodId:recipe.id,foodRevision:recipe.revision,amount:47,unit:0}]});
  run('repeats/1/decide',{day:'2025-01-01',action:'log',revision:1});
  run('copy',{from:'2025-01-01',day:'2025-01-02',meal:'Dinner',sourceMeal:'Lunch',items:[{entryId:1,entryRevision:1}]});
  run('journal',{day:'2025-01-01',revision:0,details:{weight:68,complete:true,water:500,note:'synthetic'}},'PUT');
  run('favorites',{id:'c1',favorite:true},'PUT');
  run('dashboard',{panels:['goal'],charts:[{keys:['kcal','weight'],window:7,name:'Test',style:'line',pin:true}],completeOnly:true,revision:0},'PUT');
  run('entries',{day:'2025-01-02',foodId:'c1',foodRevision:1,amount:2,unit:1,meal:'Lunch',time:'12:34'});
  const invitation=family(db,1,'POST',{action:'invite',username:'guest',revision:0});
  const login={username:'guest',password:randomBytes(20).toString('hex')};
  const member=await authenticate(db,'activate',{...login,code:invitation.code});
  const another=scope(db,member.row.id);
  const meal={name:'Synthetic combo',items:[{foodId:'173944',amount:90,unit:0}]};
  const save=(path,data,method='POST')=>diary(another,method,new URL('/api/'+path,'http://local'),data);
  run('energy',{day:'2025-01-03',revision:0,profileRevision:1,source:'profile',percent:25},'PUT');
  run('activity',{revision:1,day:'2025-01-03',name:'Loop',kcal:200,extra:true});
  run('fasts',{revision:2,action:'edit',start:Date.UTC(2025,0,3),end:Date.UTC(2025,0,3,3),offset:480});
  save('fasts',{revision:0,action:'start',offset:0});
  save('combos',meal);
  save('planned',{...meal,day:'2025-01-03',meal:'Breakfast'});
  save('cycle',{day:'2025-01-03',revision:0,cycle:{training:2300,rest:2100,week:Array(7).fill('rest')},
    special:{mode:'training',kcal:null}},'PUT');
  seedPhone(db);
  run('progress',{image:'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoFAAUAAUAmJaQAA3AA/v02aAA=',day:'2025-01-01',view:'side',measurements:{}});
  const prior=process.env.DODIET_DATA;
  try { process.env.DODIET_DATA=live;seal(cfg); }
  finally { if(prior===undefined) delete process.env.DODIET_DATA;else process.env.DODIET_DATA=prior; }
  upload(cfg,remote);
  assert.equal(records.size,1);
  const [name,stored]=[...records][0];
  assert.ok(!stored.data.includes('synthetic meal'));
  assert.equal(recover(cfg,{monthly:true},remote),'restore verified');
  assert.equal(recover(cfg,{monthly:true},{...remote,list:()=>assert.fail()}),'already checked');
  const receipt=json(join(cfg.state,'last-restore.json'));
  assert.equal(receipt.hash,json(join(cfg.state,'last-success.json')).hash);
  assert.ok(!readdirSync(cfg.state).some(x=>x.startsWith('.dodiet-')));
  const dest=join(dir,'recovered');
  recover(cfg,{name,destination:dest},remote);
  assert.throws(()=>recover(cfg,{name,destination:live},remote),/destination/);
  const copy=openDatabase(join(dest,'diary.sqlite'));
  handles.push(copy);
  assert.ok(await verify(owner(copy),password));
  assert.deepEqual(copy.prepare('SELECT barcode,gtin,micros FROM foods').get(),db.prepare('SELECT barcode,gtin,micros FROM foods').get());
  assert.equal(copy.prepare('SELECT micros FROM targets').get().micros,'{"calcium":900}');
  assert.equal((await authenticate(copy,'login',login)).row.id,member.row.id);
  for(const table of ['accounts','combos','planned','cycles','overrides','entries','targets','profile','recipes','repeats','decisions','copies','journal','dashboard','target_log','entry_times','favorites','energy_log','activity_log','fasts','tracking_state','progress','sensor_days','measurement_rules','devices'])
    assert.deepEqual(copy.prepare('SELECT * FROM '+table).all(),db.prepare('SELECT * FROM '+table).all());
  copy.close();
  stored.data[stored.data.length-1]^=1;
  assert.throws(()=>recover(cfg,{},remote),/decrypt/);
  assert.ok(!readdirSync(cfg.state).some(x=>x.startsWith('.dodiet-')));
  assert.equal(db.prepare('SELECT count(*) AS n FROM entries').get().n,3);
});
