import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {createApp} from '../server.js';
import {openDatabase,setPassword,owner,verify,scope} from '../lib/db.js';
import {diary} from '../lib/diary.js';
import {legacy} from './legacy.js';

const day='2025-02-03',meal='Dinner',barcode='012345678905';
const label={name:'Private label',barcode,base:100,kcal:140,protein:12,carbs:20,fat:1,micros:{iron:2}};
const item={foodId:'c1',foodRevision:1,amount:1,unit:1};
const schedule={name:'Private rule',items:[item],meal,start:day,active:true,weekdays:[1]};
const profile={revision:0,units:'metric',age:33,weight:70,height:170,activity:1,sex:'female'};
const chart={revision:0,panels:['water'],completeOnly:true,charts:[
  {name:'Private chart',keys:['water'],window:7,pin:true,style:'line'}]};
const target={day,kcal:2100,ratios:[20,50,30],micros:{iron:12}};
const journal={day,revision:0,details:{note:'Private note',weight:70,complete:true}};
function populate(db) {
  const call=(path,data,method='POST')=>diary(db,method,new URL('/api/'+path,'http://local'),data);
  call('foods',label);
  call('entries',{day,meal,...item,time:'17:21'});
  call('recipes',{name:'Private recipe',items:[item],servings:1});
  call('repeats',schedule);
  call('repeats/1/decide',{day,revision:1,action:'log'});
  call('copy',{from:day,day:'2025-02-04',sourceMeal:meal,meal,items:[{entryId:1,entryRevision:1}]});
  call('profile',profile,'PUT');
  call('favorites',{id:'c1',favorite:true},'PUT');
  call('dashboard',chart,'PUT');
  call('journal',journal,'PUT');
  call('targets',target,'PUT');
}
function client(url) {
  let cookie='',nonce='';
  async function call(path,data,method=data?'POST':'GET',status=200,extra={}) {
    const res=await fetch(url+'/api/'+path,{method,headers:{cookie,origin:url,'content-type':'application/json',
      'x-dodiet-session':nonce,...extra},body:data?JSON.stringify(data):undefined});
    assert.equal(res.status,status,method+' '+path);
    const next=res.headers.get('set-cookie');
    if(next) cookie=next.split(';')[0];
    const body=res.headers.get('content-type').includes('json')?await res.json():await res.text();
    if(body.nonce) nonce=body.nonce;
    return body;
  }
  return call;
}
async function household(t) {
  const db=openDatabase(':memory:'),password=randomUUID();
  await setPassword(db,password);
  populate(db);
  const server=createApp(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  t.after(async()=>{server.close();await once(server,'close');db.close();});
  const admin=client(url),member=client(url);
  const session=await admin('login',{password});
  const invite=await admin('family',{username:'Guest',revision:0,action:'invite'});
  const access={...invite,password:randomUUID()};
  return {admin,member,session,access,url,db,password};
}

test('independent authenticated sessions, identical barcode, private references, calendars, layouts and exports',async t=>{
  const {admin,member,session,access,db,url,password}=await household(t);
  const anonymous=client(url);
  for(const path of ['calendar','combos','planned','import','family','cycle','password'])
    await anonymous(path,{},'POST',401);
  await member('activate',access);
  await member('family',undefined,'GET',403);
  await member('family',{username:'another',action:'invite',revision:0},'POST',403);
  await member('entries',{...item,day,meal},'POST',401,{'x-dodiet-session':session.nonce});
  await member('entries',{...item,day,meal,account:1},'POST',400);
  for(const path of ['foods/1','recipes/1','entries/1','repeats/1']) await member(path,{revision:1},'DELETE',409);
  await member('recipes/1',undefined,'GET',404);
  await member('recipes/1/duplicate',{revision:1},'POST',409);
  await member('repeats/1/decide',{revision:1,day,action:'log'},'POST',409);
  await member('copy',{from:day,sourceMeal:meal,day:'2025-02-05',meal,items:[{entryId:1,entryRevision:1}]},'POST',409);
  await member('combos',{name:'x',items:[{entryId:1,entryRevision:1,unit:0,amount:10}]},'POST',409);
  await member('favorites',{id:'c1',favorite:true},'PUT',400);
  for(const path of ['foods?filter=recent','foods?filter=frequent','foods?filter=favorites','foods?filter=custom','repeats','recipes'])
    assert.deepEqual(await member(path),[]);
  assert.equal((await member('profile')).settings,null);
  assert.equal((await member('barcode',{code:barcode})).kind,'local-miss');
  const saved=await member('foods',{...label,name:'Other label'});
  assert.equal((await member('barcode',{code:barcode})).food.name,'Other label');
  assert.equal((await admin('barcode',{code:barcode})).food.name,label.name);
  assert.equal((await member('diary?day='+day)).entries.length,0);
  const other={...item,foodId:saved.id};
  await Promise.all([
    member('entries',{...other,day,meal,time:'05:00'}),
    admin('combos',{name:'Private combo',items:[item]}),
    member('journal',{...journal,details:{note:'Other note',weight:65}},'PUT'),
    admin('planned',{name:'Private plan',items:[item],day,meal}),
    member('targets',{...target,kcal:1800},'PUT'),
    member('profile',{...profile,age:40},'PUT')
  ]);
  const [first,second]=await Promise.all([admin('diary?day='+day),member('diary?day='+day)]);
  assert.equal(first.targets.kcal,2100);assert.equal(second.targets.kcal,1800);
  assert.equal(first.entries.length,2);assert.equal(second.entries.length,1);
  assert.equal(first.journal.details.weight,70);assert.equal(second.journal.details.weight,65);
  assert.equal(first.entries[0].time,'17:21');assert.equal(second.entries[0].time,'05:00');
  assert.equal(first.planned.length,1);assert.equal(second.planned.length,0);
  assert.equal((await member('calendar?day='+day)).items.length,0);
  await member('planned/1/decide',{day,revision:1,action:'log'},'POST',409);
  await member('planned',{name:'a',items:[{keep:0,unit:0,amount:1}],comboId:1,comboRevision:1,meal,day},'POST',409);
  const range='?from='+day+'&to=2025-02-04';
  assert.equal((await member('report'+range)).layout.charts.length,0);
  for(const format of ['json','csv']) {
    const path='export'+range+'&format='+format;
    const mine=JSON.stringify(await member(path)),theirs=JSON.stringify(await admin(path));
    assert.match(mine,/Other note/);assert.doesNotMatch(mine,/Private|digest|recovery|account/);
    assert.match(theirs,/Private note/);assert.doesNotMatch(theirs,/Other/);
  }
  assert.throws(()=>scope(db,2).prepare('SELECT * FROM entries'),/Unscoped/);
  const [a,b]=await Promise.all([client(url)('login',{password}),client(url)('login',{username:'guest',password:access.password})]);
  assert.ok(a.admin&&!b.admin);
});

test('single-use invitations, expiry, reissue, cancellation, pause, recovery and revocation',async t=>{
  const {admin,member,db,url,access}=await household(t);
  const stranger=client(url);
  db.exec('UPDATE accounts SET expires=0 WHERE id=2');
  await member('activate',access,'POST',401);
  const fresh=await admin('family',{username:'guest',action:'invite',revision:1});
  await member('activate',access,'POST',401);
  const data={...access,...fresh};
  const {recovery}=await member('activate',data);
  assert.ok(recovery);
  await stranger('activate',data,'POST',401);
  await admin('family',{username:'guest',action:'invite',revision:3},'POST',409);
  assert.deepEqual(await admin('family'),[{username:'guest',revision:3,status:'Active'}]);
  await admin('family',{username:'guest',action:'pause',revision:3});
  await member('foods',undefined,'GET',401);
  await stranger('login',data,'POST',401);
  await admin('family',{username:'guest',action:'resume',revision:4});
  await member('foods',undefined,'GET',401);
  await member('login',data);
  const reset={username:'guest',code:recovery,password:randomUUID()};
  const rotated=await stranger('recover',reset);
  assert.ok(rotated.recovery!==recovery);
  await member('foods',undefined,'GET',401);
  await member('recover',reset,'POST',401);
  const updated=await stranger('password',{current:reset.password,password:randomUUID()});
  assert.ok(updated.recovery!==rotated.recovery);
  const pending=await admin('family',{username:'demo',action:'invite',revision:0});
  await admin('family',{username:'demo',action:'cancel',revision:1});
  await member('activate',{...pending,password:randomUUID()},'POST',401);
  assert.equal((await admin('family')).length,1);
});

test('energy, fasts, exports and stale sign-ins remain account-bound',async t=>{
  const {admin,member,access,session,url}=await household(t);
  const anonymous=client(url);
  await member('activate',access);
  const edit={action:'edit',start:Date.parse(day),end:Date.parse(day)+3600000,offset:0,revision:0};
  const sport={day,name:'Private activity',extra:true,kcal:55,revision:1};
  for(const path of ['energy','activity','fasts','adaptive']) await anonymous(path,{},'POST',401);
  await admin('fasts',edit);
  await admin('activity',sport);
  await admin('energy',{revision:2,day,percent:100,profileRevision:1,source:'profile'},'PUT');
  await member('activity/1',{revision:0},'DELETE',409);
  await member('fasts/1',edit,'PUT',409);
  await member('fasts',edit,'POST',401,{'x-dodiet-session':session.nonce});
  assert.deepEqual((await member('fasts')).items,[]);
  const empty=await member('energy?day='+day);
  assert.equal(empty.revision,0);
  assert.equal(empty.days.at(-1).energy.spent,null);
  await member('fasts',{...edit,end:edit.end+3600000});
  await member('activity',{...sport,name:'Member activity',kcal:90});
  assert.equal((await admin('diary?day='+day)).energy.fastHours,1);
  assert.equal((await member('diary?day='+day)).energy.fastHours,2);
  for(const format of ['csv','json']){
    const path='export?from='+day+'&to='+day+'&format='+format;
    assert.doesNotMatch(JSON.stringify(await member(path)),/Private activity/);
    assert.match(JSON.stringify(await admin(path)),/Private activity/);
    await member(path,undefined,'GET',401,{'x-dodiet-session':session.nonce});
  }
  await admin('family',{username:'guest',action:'pause',revision:2});
  await member('fasts',undefined,'GET',401);
  await member('activity',sport,'POST',401);
  await member('energy?day='+day,undefined,'GET',401);
});

test('populated schema 5 upgrade preserves every original field, owner login, v5 rollback snapshot and v7 restore',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dodiet-upgrade-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'diary.sqlite'),pass=randomUUID();
  let db=openDatabase(path);
  await setPassword(db,pass);populate(db);legacy(db);
  const before=new Map();
  for(const {name} of db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all())
    before.set(name,db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all());
  const snapshot=(mode,folder,file)=>execFileSync(process.execPath,['scripts/snapshot.js',mode,join(dir,file)],{env:{...process.env,DODIET_DATA:folder}});
  const rollback=join(dir,'rollback'),restore=join(dir,'restore');
  snapshot('backup',dir,'before.sqlite');db.close();
  execFileSync(process.execPath,['scripts/rehearse.js',join(dir,'before.sqlite')]);
  db=openDatabase(path);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,9);
  assert.ok(await verify(owner(db),pass));
  for(const [name,rows] of before) {
    assert.ok(rows.length,name);
    assert.deepEqual(db.prepare('SELECT '+Object.keys(rows[0]).join(',')+' FROM '+name+' ORDER BY rowid').all(),rows);
  }
  const uid=db.prepare('SELECT uid FROM accounts').get().uid;
  assert.match(uid,/^[a-f0-9-]{36}$/);
  snapshot('backup',dir,'after.sqlite');db.close();
  snapshot('restore',rollback,'before.sqlite');
  db=new DatabaseSync(join(rollback,'diary.sqlite'),{readOnly:true});
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,5);
  for(const [name,rows] of before) assert.deepEqual(db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all(),rows);
  db.close();
  snapshot('restore',restore,'after.sqlite');
  db=openDatabase(join(restore,'diary.sqlite'));
  assert.equal(db.prepare('SELECT uid FROM accounts').get().uid,uid);
  assert.ok(await verify(owner(db),pass));
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  db.close();
});
