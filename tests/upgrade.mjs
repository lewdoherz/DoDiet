// Run from a checkout with the previous release in its local Git object store.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,mkdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {openDatabase} from '../lib/db.js';
import {authenticate} from '../lib/accounts.js';
import {seedPhone} from './phone.js';
import {diary} from '../lib/diary.js';

const v9=process.argv.includes('--from-v9');
const v8=v9||process.argv.includes('--from-v8');
const newer=v8||process.argv.includes('--from-v7');
const release=v9?'549c76445eb8eb9d149a807ecb8a7ae9e0d54e5a':v8?'d872aa4c9a44896c85f27cac5c96f85462214cae':newer?'b3bbb7d9337751f10ed852de660a7b7c677daa3f':'611c192d0f064c5aaeaddb59850ff71414d372c9';
const dir=mkdtempSync(join(tmpdir(),'dodiet-v6-')),old=join(dir,'old'),live=join(dir,'data');
const handles=[];
const use=db=>{handles.push(db);return db;};
const path=d=>join(d,'diary.sqlite');
const exec=(cmd,args,env)=>execFileSync(cmd,args,{windowsHide:true,env});
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const snap=(mode,dest,file,root='.')=>exec(process.execPath,[join(root,'scripts/snapshot.js'),mode,file],{...process.env,DODIET_DATA:dest});
const tables=db=>db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(r=>r.name);
const rows=(db,list=tables(db))=>list.map(name=>db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all());
const version=db=>db.prepare('PRAGMA user_version').get().user_version;
const url=p=>new URL('/api/'+p,'http://local');
try {
  mkdirSync(old);
  const tar=join(dir,'release.tar');
  exec('git',['archive','--format=tar','-o',tar,release,'lib','public','scripts','package.json']);
  execFileSync('tar',['-xf','release.tar','-C','old'],{cwd:dir,windowsHide:true});
  const load=name=>import(pathToFileURL(join(old,'lib',name+'.js')).href);
  const prior=await load('db'),accounts=await load('accounts'),app=await load('diary');
  const db=use(prior.openDatabase(path(live)));
  assert.equal(version(db),v9?8:newer?7:6);
  const owner={password:randomUUID()},member={username:'member',password:randomUUID()};
  await prior.setPassword(db,owner.password);
  const invite=username=>accounts.family(db,1,'POST',{action:'invite',username,revision:0});
  for(const username of ['member','paused']) {
    const {row}=await accounts.authenticate(db,'activate',{...invite(username),password:username==='member'?member.password:randomUUID()});
    const view=prior.scope(db,row.id);
    app.diary(view,'PUT',url('journal'),{revision:0,day:'2025-01-01',details:{complete:true,note:'Demo '+username}});
    if(username==='paused') accounts.family(db,1,'POST',{username,action:'pause',revision:row.revision});
  }
  invite('pending');
  const post=(p,data,method='POST')=>app.diary(db,method,url(p),data);
  const day='2025-01-01',meal='Dinner';
  const food=post('foods',{name:'Demo',base:100,kcal:200,protein:12,carbs:20,fat:6,micros:{iron:1}});
  const item={foodId:food.id,foodRevision:1,unit:1,amount:1};
  const combo={name:'Demo plate',items:[item]};
  post('entries',{...item,meal,day,time:'18:00'});
  post('recipes',{...combo,servings:1});
  post('combos',combo);
  post('planned',{...combo,day,meal});
  post('repeats',{...combo,meal,start:day,weekdays:[3],active:true});
  post('repeats/1/decide',{day,action:'log',revision:1});
  post('copy',{from:day,sourceMeal:meal,meal,day:'2025-01-02',items:[{entryId:1,entryRevision:1}]});
  post('favorites',{id:food.id,favorite:true},'PUT');
  post('profile',{units:'metric',height:160,weight:67,age:32,sex:'female',activity:1,revision:0},'PUT');
  post('targets',{day,ratios:[25,40,35],kcal:2000},'PUT');
  post('cycle',{day,revision:1,cycle:{week:Array(7).fill('training'),training:2200,rest:1900},special:{mode:'rest',kcal:null}},'PUT');
  post('dashboard',{revision:0,panels:['water'],charts:[],completeOnly:true},'PUT');
  if(newer) {
    post('entries',{...item,foodId:'r1',unit:0,meal,day});
    post('activity',{day,name:'Walk',kcal:100,extra:true,revision:0});
    post('energy',{day,source:'profile',percent:100,profileRevision:1,revision:1},'PUT');
    post('fasts',{action:'start',offset:0,revision:2});
  }
  if(v9) {
    post('wellness',{revision:0,priorities:['iron']},'PUT');
    post('observations',{day,metric:'pulse',time:'08:30',value:64});
    post('progress',{image:'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoFAAUAAUAmJaQAA3AA/v02aAA=',day,view:'front',measurements:{}});
    post('annotations',{day,caption:'Example',revision:0},'PUT');
    const csv={text:'Day,Time,Metric,Amount,Unit\n2025-01-01,09:00,Weight,66,kg'};
    const preview=app.diary(db,'POST',url('csv'),csv);
    post('csv',{...csv,ticket:preview.ticket,selected:[0]});
  }
  const names=tables(db),original=rows(db);
  for(const [i,r] of original.entries()) assert.ok(r.length,names[i]);
  const before=join(dir,'before.sqlite'),after=join(dir,'after.sqlite');
  snap('backup',live,before,old);
  db.close();
  const hash=digest(before);
  exec(process.execPath,['scripts/rehearse.js',before]);
  assert.equal(hash,digest(before));
  const fresh=join(dir,'migrate');
  snap('restore',fresh,before);
  const v7=use(openDatabase(path(fresh)));
  assert.equal(version(v7),9);
  assert.deepEqual(rows(v7,names),original);
  assert.equal(tables(v7).length,names.length+(v9?3:newer?8:12));
  assert.equal((await authenticate(v7,'login',member)).row.id,2);
  assert.equal((await authenticate(v7,'login',owner)).row.id,1);
  const current=diary(v7,'GET',url('diary?day='+day));
  if(newer) {
    assert.equal(current.targets.kcal,1900);
    assert.ok(current.fasting);
    assert.equal(current.entries.at(-1).food.ingredients.length,1);
    assert.deepEqual(rows(v7,names),original);
    const prefs=diary(v7,'GET',url('preferences'));
    diary(v7,'PUT',url('preferences'),{...prefs,groups:[...prefs.groups,{id:'group1',name:'Extra'}]});
    diary(v7,'POST',url('batch'),{day,action:'add',meal:'group1',items:[item,{foodId:'173944',amount:50,unit:0}]});
    diary(v7,'PUT',url('targets'),{...diary(v7,'GET',url('targets')),day,maxima:{sodium:2000}});
  } else {
  assert.equal(current.targets.kcal,1900);
  assert.equal(current.energy.baseline,null);
  diary(v7,'POST',url('activity'),{day,name:'Walk',kcal:100,extra:true,revision:0});
  diary(v7,'PUT',url('energy'),{day,source:'profile',percent:100,profileRevision:1,revision:1});
  diary(v7,'POST',url('fasts'),{action:'start',offset:0,revision:2});
  }
  seedPhone(v7);
  const result=rows(v7);
  snap('backup',fresh,after);v7.close();
  exec(process.execPath,['scripts/rehearse.js',after]);
  const restore=join(dir,'restore'),rollback=join(dir,'rollback');
  snap('restore',restore,after);
  const recovered=use(openDatabase(path(restore)));
  assert.equal(version(recovered),9);
  assert.deepEqual(rows(recovered),result);
  assert.equal(recovered.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  recovered.close();
  snap('restore',rollback,before,old);
  const originalDb=use(prior.openDatabase(path(rollback)));
  assert.equal(version(originalDb),v9?8:newer?7:6);
  assert.deepEqual(rows(originalDb),original);
  assert.equal((await accounts.authenticate(originalDb,'login',member)).row.id,2);
  assert.equal(app.diary(originalDb,'GET',url('diary?day='+day)).entries.length,newer?3:2);
  originalDb.close();
  const check=use(new DatabaseSync(before,{readOnly:true}));
  assert.equal(version(check),v9?8:newer?7:6);
  if(newer) console.log('Pinned '+(v9?'v0.9':v8?'v0.8':'v0.7')+' → v1.0 passed. All '+names.length+' tables including sequences, four account states, new records, restore and prior rollback verified.');
  else console.log('Pinned v0.6 → v1.0 passed. All '+names.length+' source tables including sequences, four account states, restore and v0.6 rollback verified.');
} finally {
  for(const db of handles) if(db.isOpen) db.close();
  rmSync(dir,{recursive:true,force:true});
}
