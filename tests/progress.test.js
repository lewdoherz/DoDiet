import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {openDatabase,scope,setPassword} from '../lib/db.js';
import {family,authenticate} from '../lib/accounts.js';
import {diary} from '../lib/diary.js';
import {parseCSV} from '../lib/transfer.js';
import {duration,reference,massRatio,regression,reminders,settingsDefault} from '../public/well.js';

const day='2024-03-01',time='07:30',meal='Lunch',range='?from='+day+'&to='+day;
const pass=()=>randomBytes(22).toString('base64url');
const image='UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoFAAUAAUAmJaQAA3AA/v02aAA='; // solid 5 px canvas
const photo={image,day,view:'front',measurements:{weight:70}};
const api=(db,id=1)=>(path,data,method=data?'POST':'GET')=>diary(scope(db,id),method,new URL('/api/'+path,'http://local'),data);
async function two(t){
  const db=openDatabase(':memory:');t.after(()=>db.close());
  await setPassword(db,pass());
  const invite=family(db,1,'POST',{username:'member',revision:0,action:'invite'});
  await authenticate(db,'activate',{...invite,password:pass()});
  return [api(db),api(db,2)];
}
test('private readings, custom definitions, sleep, blood pressure, series, chart notes and stale edits',async t=>{
  const [a,b]=await two(t);
  const custom=[{id:'user1',type:'count',unit:'laps',name:'Walking laps',frequency:'weekly'}];
  a('wellness',{custom,revision:0},'PUT');
  assert.throws(()=>a('wellness',{revision:0},'PUT'),{status:409});
  assert.throws(()=>a('wellness',{custom:[],revision:1},'PUT'),{status:400});
  assert.equal(b('wellness').custom.length,0);
  const record={day,time,metric:'user1',value:8};
  const {id}=a('observations',record);
  a('observations',{...record,time:'12:20',value:2});
  a('observations/'+id,{...record,value:4,revision:1},'PUT');
  assert.throws(()=>a('observations/'+id,{...record,revision:1},'PUT'),{status:409});
  assert.throws(()=>b('observations',record),{status:400});
  assert.throws(()=>b('observations/'+id,{revision:2},'DELETE'),{status:409});
  a('observations',{day,time,metric:'pressure',value:110,diastolic:75});
  a('observations',{day,time,metric:'sleep',bedDate:'2024-02-29',bedTime:'23:00',quality:4});
  assert.throws(()=>a('observations',{day,time:'08:00',metric:'sleep',bedDate:day,bedTime:'07:00'}),/overlaps/);
  assert.equal(duration(day,time,day,'20:00'),null);
  for(const bad of [{metric:'mood',value:0},{metric:'steps',value:.5},{metric:'sleep'},{metric:'pressure',value:1}])
    assert.throws(()=>a('observations',{day,time,...bad}),{status:400});
  a('annotations',{day,revision:0,caption:'Rest day'},'PUT');
  assert.throws(()=>a('annotations',{day,revision:0,caption:''},'PUT'),{status:409});
  const r=a('report'+range).days[0];
  assert.equal(r.more.bio_sleep,8.5);assert.equal(r.more.bio_quality,4);
  assert.equal(r.more.bio_pressure,110);assert.equal(r.more.bio_diastolic,75);
  assert.equal(r.more.bio_user1,6);assert.equal(r.annotation.caption,'Rest day');
  assert.equal(b('report'+range).days[0].annotation,undefined);
  assert.deepEqual(b('observations'+range),[]);
  const chart={name:'Daily laps',keys:['bio_user1','score_Vitamins'],pin:true,style:'bar',window:1};
  const save={panels:['scores'],charts:[chart],completeOnly:false,wide:['scores'],revision:0};
  a('dashboard',save,'PUT');
  assert.throws(()=>b('dashboard',save,'PUT'),{status:400});
  assert.deepEqual(a('report'+range).layout.wide,['scores']);
  a('observations/'+id,{revision:2},'DELETE');
  assert.equal(a('report'+range).days[0].more.bio_user1,2);
});
test('private photo service, owner-only receipt, type and size limits, fresh media restore and damage detection',async t=>{
  const [a,b]=await two(t);
  const {id}=a('progress',photo);
  assert.deepEqual(b('progress'),[]);
  assert.throws(()=>b('progress/'+id),{status:404});
  assert.throws(()=>b('progress/'+id,{},'DELETE'),{status:409});
  assert.throws(()=>b('recovery'),{status:403});
  assert.equal(a('recovery').schema,8);
  assert.throws(()=>a('progress',photo),{status:400});
  a('progress/'+id,{},'DELETE');
  const junk=Buffer.from(image,'base64');junk.write('EXIF',12);
  for(const s of ['abc',junk.toString('base64'),image+'a','X'.repeat(131076)])
    assert.throws(()=>a('progress',{...photo,image:s}),{status:400});
  const root=mkdtempSync(join(tmpdir(),'dd-photo-')),live=join(root,'live'),dest=join(root,'restored'),backup=join(root,'copy.sqlite');
  const exec=(mode,d)=>execFileSync(process.execPath,['scripts/snapshot.js',mode,backup],{env:{...process.env,DODIET_DATA:d},stdio:'pipe'});
  const db=openDatabase(join(live,'diary.sqlite'));
  try{
    await setPassword(db,pass());api(db)('progress',photo);
    exec('backup',live);exec('restore',dest);
    const restored=openDatabase(join(dest,'diary.sqlite'));
    try{assert.equal(api(restored)('progress/1').image,image);}finally{restored.close();}
    const bad=openDatabase(backup);bad.exec("UPDATE progress SET digest=''");bad.close();
    assert.throws(()=>exec('restore',join(root,'reject')));
  }finally{db.close();rmSync(root,{recursive:true,force:true});}
});
test('offline identity, food revisions, receipt replay, timestamp and wrong account',async t=>{
  const [a,b]=await two(t);
  const {uid}=a('locker'),token=randomUUID();
  const item={day,time,meal,amount:90,unit:0,foodId:'169757'};
  const entry={uid,token,item};
  assert.throws(()=>b('sync',entry),{status:403});
  const first=a('sync',entry);assert.equal(a('sync',entry).id,first.id);
  assert.equal(a('sync',entry).replayed,true);
  assert.throws(()=>a('sync',{...entry,item:{...item,amount:2}}),{status:409});
  assert.throws(()=>a('sync',{uid,token:randomUUID(),item:{...item,foodRevision:2}}),{status:409});
  const rows=a('diary?day='+day).entries;assert.equal(rows.length,1);assert.equal(rows[0].time,time);
  assert.equal(b('diary?day='+day).entries.length,0);
  a('entries/'+first.id,{revision:1},'DELETE');assert.ok(a('sync',entry).replayed);
  assert.equal(a('diary?day='+day).entries.length,0);
});
test('servings and biometric CSV, leap days, duplicate review, stale proof, mapping, invalid and partial rows',async t=>{
  const [a,b]=await two(t);
  assert.deepEqual(parseCSV('A,B\r\n"line\n2","escaped ""one"""')[1],['line\n2','escaped "one"']);
  assert.throws(()=>parseCSV('A,B\n"oops'));
  const text='\uFEFFDay,Time,Group,Food Name,Amount,Energy (kJ),Protein (g),Carbs (g),Fat (g),Vitamin C (mcg),Iron (mg)\r\n'+
    '03/01/2024,2:05 PM,Custom,"Rice, plain",1 cup,418.4,3,20,2,2000,0\r\n03/40/2024,09:00,Lunch,Rice,1 cup,90,3,18,1,2,';
  const mapping={text,format:'mdy',groups:{Custom:meal}};
  const preview=a('csv',mapping);
  assert.ok(preview.rows[1].error);assert.ok(!preview.rows[0].error);
  const apply={...mapping,ticket:preview.ticket,selected:[0]};
  assert.throws(()=>b('csv',apply),{status:409});
  assert.throws(()=>a('csv',{...apply,selected:[0,1]}),{status:400});
  assert.equal(a('diary?day='+day).entries.length,0);
  assert.equal(a('csv',apply).count,1);
  assert.throws(()=>a('csv',apply),{status:409});
  assert.equal(a('csv',mapping).rows[0].error,'Already imported');
  const row=a('diary?day='+day).entries[0];
  assert.equal(row.time,'14:05');assert.equal(row.food.name,'Rice, plain');
  assert.equal(row.food.micros.c,2);assert.equal(row.food.micros.iron,0);
  assert.ok(Math.abs(row.food.kcal-100)<.001);
  const bio={text:'Day,Time,Group,Metric,Unit,Amount\n2024-02-29,07:20,,Weight,lb,140\n2024-02-29,07:21,,Blood glucose,mg/dL,80'};
  const p=a('csv',bio);assert.ok(p.rows[1].error);
  a('csv',{...bio,ticket:p.ticket,selected:[0]});
  assert.ok(Math.abs(a('observations?from=2024-02-29&to='+day)[0].value-63.50293)<.001);
  const input={text:'Day,Time,Group,Food Name,Amount,Category\n2024-03-01,,Lunch,Rice,1 cup,Grains'};
  assert.deepEqual(a('csv',input).unlinked,[0]);
  input.links={0:{foodId:'169757',unit:0,amount:125}};
  a('csv',{...input,selected:[0],ticket:a('csv',input).ticket});
  assert.equal(a('diary?day='+day).entries.at(-1).amount,125);
});
test('reference category boundaries, reported ratios, paired linear fit and density',async t=>{
  const ref=(age,sex='female',stage)=>reference({age,sex},stage);
  assert.equal(ref(18),undefined);assert.equal(ref(19).iron,18);assert.equal(ref(51).iron,8);
  assert.equal(ref(31,'female','pregnancy').magnesium,360);
  assert.equal(ref(35,'female','lactation').a,1300);
  assert.equal(ref(65,'male','pregnancy'),undefined);assert.equal(ref(71,'male').d,20);
  const data={count:1,micros:{c:1,b12:2},reported:{c:1,b12:1}};
  assert.equal(massRatio(data,['c','b12']),500);
  assert.equal(massRatio({...data,count:2},['c','b12']),null);
  assert.equal(massRatio({...data,micros:{c:2,b12:0}},['c','b12']),null);
  const fit=regression([[1,3],[2,5],[3,7],[5,null]]);
  assert.equal(fit.n,3);assert.equal(fit.r,1);assert.equal(fit.slope,2);
  assert.equal(regression([[2,3],[2,4],[2,5]]).r,null);
  const [a]=await two(t);
  assert.equal(a('templates').length,16);
  assert.ok(a('foods?q=chao%20xiang%20gu').some(f=>f.id==='168435'));
  for(const basis of ['energy','mass','serving']){
    const rows=a('density?key=c&scope=all&basis='+basis+'&q=broccoli');
    assert.ok(rows.length&&rows.every((r,i)=>!i||r.n<=rows[i-1].n));
    if(basis==='energy')assert.ok(rows.every(r=>Math.abs(r.kcal-100)<1e-6));
    if(basis==='mass')assert.ok(rows.every(r=>r.amount===100));
  }
});
test('quiet hours, weekly review and fast windows follow local time and logged items',()=>{
  const s={...settingsDefault,alerts:['meal','water','review','start','end','finish','weight','measure','supplement'].map(kind=>
    ({kind,meal,amount:500,metric:'pulse',weekday:5,time:'08:00'}))};
  const data={day,journal:{details:{}},entries:[]};
  assert.equal(reminders(s,data,'22:20').length,0);
  assert.equal(reminders(s,data,'06:59').length,0);
  assert.equal(reminders(s,data,'20:01').length,8);
  data.fasting=true;data.entries=[{meal,food:{}},{meal,food:{supplement:true}}];
  data.journal.details={complete:true,water:500,weight:60};
  assert.deepEqual(reminders(s,data,'09:00',[{metric:'pulse'}]).map(r=>r.kind),['review','end']);
});
