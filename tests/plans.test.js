import {legacy} from './legacy.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { openDatabase, owner, setPassword, verify } from '../lib/db.js';
import { diary } from '../lib/diary.js';
import { microKeys, portion, sum, estimate, plannedEnergy, splitMacros, lb, inch } from '../public/shared.js';

const day='2026-03-08', meal='Lunch', next='2026-03-09';
const drink={name:'Sample shake',measure:'ml',base:200,kcal:126,protein:7,carbs:11,fat:6,
  micros:{iron:0,calcium:106},barcode:'4006381333931'};
const profile={units:'metric',height:175,weight:70,age:35,sex:'male',activity:1,goal:68};
const item=(food,amount=1,unit=1)=>({foodId:food.id,foodRevision:food.revision,amount,unit});
const api=db=>(path,method='GET',data)=>diary(db,method,new URL('/api/'+path,'http://local'),data);
const error=status=>e=>e.status===status;
function fixture(t) {
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  const run=api(db);
  const food=run('foods','POST',drink);
  const fruit=run('foods?q=banana').find(f=>f.id==='173944');
  const batch={name:'Berry bowl',servings:2.5,yieldG:475,items:[item(food),item(fruit,150,0)]};
  const recipe=run('recipes','POST',batch);
  const plan={name:'Brunch',meal,start:day,active:true,weekdays:[0,1],items:[item(recipe,0.5),item(food,50,0)]};
  return {run,food,fruit,batch,recipe,plan};
}

test('one batch uses measured yield only, scales every nutrient and preserves partial, unknown and zero coverage',t=>{
  const {run,food,fruit,batch,recipe}=fixture(t);
  assert.deepEqual(recipe.units,[['g',1],['serving',190]]);
  assert.deepEqual(portion(recipe,1.25,1),portion(recipe,237.5,0));
  const half=portion(recipe,237.5,0);
  assert.equal(half.kcal,(food.kcal+fruit.kcal*1.5)/2);
  assert.deepEqual(run('foods?filter=recipes'),[recipe]);
  assert.equal(run('foods?ingredients=1&q=berry+bowl').length,0);
  assert.equal(run('foods?q=4006381333931')[0].id,food.id);
  const all=Object.fromEntries(microKeys.filter(k=>k!=='net').map((key,i)=>[key,i]));
  const complete=run('foods','POST',{...drink,barcode:null,micros:all});
  const test=run('recipes','POST',{...batch,items:[item(complete,5),item(food)]});
  const single=portion(test,1,1);
  for(const k of Object.keys(all)) {
    assert.ok(Math.abs(single.micros[k]-(5*all[k]+(drink.micros[k]||0))/2.5)<1e-9);
    assert.equal(test.partial.includes(k),!(k in drink.micros));
  }
  assert.equal(single.micros.a,0);
  const only=run('recipes','POST',{...batch,yieldG:null,items:[item(food)]});
  assert.deepEqual(only.units,[['serving',1]]);
  assert.equal(only.micros.iron,0);
  assert.equal(only.micros.c,undefined);
  assert.throws(()=>run('entries','POST',{day,meal,...item(only,1,1)}),error(400));
  run('entries','POST',{day,meal,...item(test,1,1)});
  const totals=run('diary?day='+day).totals;
  assert.equal(totals.partial.c,true);
  assert.equal(totals.partial.iron,undefined);
  assert.equal(run('trends?end='+day).days.at(-1).partial.c,true);
  for(const invalid of [{servings:0},{servings:-1},{yieldG:0},{yieldG:-1},{items:[]},{items:[item(recipe)]},
    {items:[item(food,0)]},{items:[item(food,5,2)]},{items:[{keep:0,amount:1,unit:0}]}])
    assert.throws(()=>run('recipes','POST',{...batch,...invalid}),error(400));
});

test('stale edits, retained ingredients and archived recipe logs survive later label and recipe changes',t=>{
  const {run,food,batch,recipe}=fixture(t);
  const {id}=run('entries','POST',{day,meal,...item(recipe,0.75)});
  const saved=run('recipes/1');
  run('foods/1','DELETE',{revision:food.revision});
  assert.throws(()=>run('recipes','POST',batch),error(409));
  const edit={...batch,revision:saved.revision,servings:4,items:[{keep:0,unit:1,amount:2}]};
  const revised=run('recipes/1','PUT',edit);
  assert.equal(revised.kcal,drink.kcal*2);
  assert.throws(()=>run('recipes/1','PUT',edit),error(409));
  assert.throws(()=>run('entries','POST',{day,meal,...item(recipe)}),error(409));
  run('recipes/1','DELETE',{revision:revised.revision});
  run('entries/'+id,'PUT',{day,meal,unit:0,amount:95,revision:1});
  const old=run('diary?day='+day);
  assert.deepEqual(old.entries[0].food,recipe);
  assert.equal(old.totals.kcal,recipe.kcal*95/475);
  assert.equal(run('foods?filter=recent').length,0);
});

test('civil-day schedules require explicit decisions and stay once-only after edits, pauses and skips',t=>{
  const {run,plan,recipe}=fixture(t);
  run('repeats','POST',plan);
  const get=d=>run('diary?day='+d);
  const decide=(date,action,revision=1)=>run('repeats/1/decide','POST',{day:date,action,revision});
  assert.equal(get('2026-03-01').due.length,0);
  assert.equal(get('2026-03-10').due.length,0);
  assert.equal(get(day).due.length,1);
  assert.equal(get(day).entries.length,0);
  assert.throws(()=>decide('2026-03-10','log'),error(409));
  assert.throws(()=>decide(day,'log',42),error(409));
  const rule=run('repeats/1');
  const expected=sum(rule.items);
  run('recipes/1','DELETE',{revision:recipe.revision});
  decide(day,'log');
  assert.throws(()=>decide(day,'log'),error(409));
  assert.throws(()=>decide(day,'skip'),error(409));
  assert.equal(get(day).due.length,0);
  assert.deepEqual(get(day).totals,expected);
  assert.equal(get(day).entries.length,2);
  decide(next,'skip');
  assert.throws(()=>decide(next,'log'),error(409));
  assert.equal(get(next).entries.length,0);
  const revised={...plan,revision:1,items:[{keep:0,amount:1,unit:1}],active:false};
  run('repeats/1','PUT',revised);
  assert.equal(get('2026-03-15').due.length,0);
  run('repeats/1','PUT',{...revised,revision:2,active:true,meal:'Dinner'});
  assert.equal(get(day).due.length,0);
  assert.equal(get(next).due.length,0);
  assert.equal(get('2026-03-15').due[0].meal,'Dinner');
  run('repeats/1','DELETE',{revision:3});
  assert.equal(get('2026-03-15').due.length,0);
  assert.deepEqual(get(day).totals,expected);
  assert.throws(()=>run('repeats','POST',{...revised,items:[plan.items[1]],weekdays:[]}),error(400));
});

test('selected copy preserves snapshots, rejects duplicate or stale sets atomically and can seed a repeat',t=>{
  const {run,recipe,food,plan}=fixture(t);
  for (const ref of [item(recipe),item(food),item(food,50,0)]) run('entries','POST',{day,meal,...ref});
  const from=run('diary?day='+day).entries;
  const items=from.map(e=>({entryId:e.id,entryRevision:e.revision,amount:e.amount,unit:e.unit}));
  const copy={from:day,sourceMeal:meal,day:next,meal:'Dinner',items:[items[1],items[0]]};
  run('recipes/1','DELETE',{revision:1});
  run('repeats','POST',{...plan,items:copy.items});
  assert.deepEqual(run('repeats/1').items[1].food,recipe);
  assert.throws(()=>run('copy','POST',{...copy,day}),error(400));
  assert.throws(()=>run('copy','POST',{...copy,items:[items[0],items[0]]}),error(409));
  assert.equal(run('diary?day='+next).entries.length,0);
  run('copy','POST',copy);
  assert.throws(()=>run('copy','POST',copy),error(409));
  assert.throws(()=>run('copy','POST',{...copy,items:[items[2],items[0]]}),error(409));
  const dest=run('diary?day='+next);
  assert.equal(dest.entries.length,2);
  assert.deepEqual(dest.entries[1].food,recipe);
  run('entries/'+dest.entries[1].id,'DELETE',{revision:1});
  run('copy','POST',{...copy,items:[items[0]]});
  assert.deepEqual(run('diary?day='+day).entries,from);
  assert.throws(()=>run('copy','POST',{...copy,items:[{...items[2],entryRevision:2}]}),error(409));
});

test('metric and imperial estimates agree, goal weight never changes energy, macro ratios are optional',t=>{
  const {run}=fixture(t);
  const n=estimate(profile);
  assert.equal(n.resting,1624);
  assert.equal(n.kcal,2233);
  assert.equal(estimate({...profile,sex:'female'}).resting,1458);
  assert.equal(estimate({...profile,units:'imperial',height:175/inch,weight:70/lb,goal:68/lb}).kcal,n.kcal);
  assert.equal(estimate({...profile,goal:null}).kcal,n.kcal);
  for(const bad of [{units:'g'},{age:18},{age:79},{sex:'unknown'},{weight:0},{goal:-3},{height:70},{activity:4}])
    assert.equal(estimate({...profile,...bad}),null);
  assert.deepEqual(splitMacros(2000,[20,50,30]),[100,250,66.7]);
  assert.equal(splitMacros(2000,[20,51,30]),null);
  const before=run('targets','PUT',{...run('targets'),kcal:2345,micros:{iron:15}});
  assert.equal(run('profile').settings,null);
  run('profile','PUT',{...profile,revision:0});
  assert.deepEqual(run('profile').settings,profile);
  assert.deepEqual(run('targets'),before);
  assert.throws(()=>run('profile','PUT',{...profile,revision:0}),error(409));
  run('profile','DELETE',{revision:1});
  assert.equal(run('profile').settings,null);
  assert.deepEqual(run('targets'),before);
  run('targets','PUT',{...before,protein:150,previous:before});
  assert.throws(()=>run('targets','PUT',{...before,kcal:n.kcal,previous:before}),error(409));
  assert.equal(run('targets').protein,150);
});

test('energy adjustment is optional, bounded and independent of goal weight or saved targets',t=>{
  const {run}=fixture(t);
  const n=estimate(profile);
  assert.equal(plannedEnergy(n),2233);
  assert.equal(plannedEnergy(n,-175),2058);
  assert.equal(plannedEnergy(n,175),2408);
  assert.equal(plannedEnergy({resting:1020,kcal:1200},-181),null);
  assert.equal(plannedEnergy({resting:900,kcal:1100},-101),null);
  assert.equal(plannedEnergy({resting:900,kcal:1100},-100),1000);
  assert.equal(plannedEnergy({resting:2000,kcal:3000},501),null);
  for(const adjustment of [-600,-447,447,1.5,null,'-15',false,Infinity]) {
    assert.equal(plannedEnergy(n,adjustment),null);
    assert.throws(()=>run('profile','PUT',{...profile,adjustment,revision:0}),error(400));
  }
  const before=run('targets');
  run('profile','PUT',{...profile,adjustment:-200,revision:0});
  const {settings}=run('profile');
  assert.equal(settings.adjustment,-200);
  assert.equal(plannedEnergy(estimate({...settings,goal:80}),settings.adjustment),2033);
  run('profile','PUT',{...settings,adjustment:0,revision:1});
  assert.equal(run('profile').settings.adjustment,undefined);
  assert.deepEqual(run('targets'),before);
});

test('ratio mode recalculates authoritative grams, survives restart and stale edits and switches back to fixed',t=>{
  const dir=mkdtempSync(join(tmpdir(),'dodiet-ratios-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const filename=join(dir,'diary.sqlite');
  let db=openDatabase(filename),run=api(db);
  try {
    const fixed=run('targets');
    assert.equal(fixed.ratios,undefined);
    for(const ratios of [[],false,{},'20,50,30',[0,50,50],[20,30],[33,33,33],[20,50,31],[-5,45,60],
      [30,30,null],[10,40,50,0],[0.01,49.99,50]]) {
      assert.throws(()=>run('targets','PUT',{...fixed,ratios}),error(400));
    }
    assert.deepEqual(run('targets'),fixed);
    const ratios=[22.5,47.5,30],micros={calcium:800};
    const ratioMode=run('targets','PUT',{...fixed,day,ratios,micros,protein:1,previous:fixed});
    assert.deepEqual(ratioMode,{kcal:2000,protein:112.5,carbs:237.5,fat:66.7,ratios,micros});
    run('profile','PUT',{...profile,adjustment:-150,revision:0});
    db.close();
    db=openDatabase(filename);
    run=api(db);
    assert.equal(run('profile').settings.adjustment,-150);
    assert.deepEqual(run('targets'),ratioMode);
    const target=run('targets','PUT',{kcal:2400,day,previous:ratioMode});
    assert.deepEqual(target,{kcal:2400,protein:135,carbs:285,fat:80,ratios,micros});
    assert.deepEqual(run('trends?end='+day).targets,target);
    assert.deepEqual(run('diary?day='+day).targets,target);
    assert.throws(()=>run('targets','PUT',{...fixed,previous:ratioMode,ratios:null}),error(409));
    assert.throws(()=>run('targets','PUT',{kcal:5}),error(400));
    run('profile','DELETE',{revision:1});
    assert.deepEqual(run('targets'),target);
    const manual=run('targets','PUT',{...target,previous:target,ratios:null,kcal:2190});
    assert.deepEqual(manual,{kcal:2190,protein:135,carbs:285,fat:80,micros});
    db.close();
    db=openDatabase(filename);
    assert.deepEqual(api(db)('targets'),manual);
  } finally {if(db.isOpen) db.close();}
});

test('v2 and v3 restores migrate intact and current backups restore ratios, plans, decisions, copies and profile',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dodiet-plan-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=folder=>join(folder,'diary.sqlite');
  let db=openDatabase(file(dir));
  const pw=randomBytes(20).toString('hex');
  await setPassword(db,pw);
  const food=api(db)('foods','POST',drink);
  api(db)('targets','PUT',{...api(db)('targets'),micros:{d:10}});
  api(db)('entries','POST',{...item(food),day,meal});
  legacy(db);
  db.exec('DROP TRIGGER remove_time; DROP TABLE journal; DROP TABLE entry_times; DROP TABLE favorites; DROP TABLE dashboard; DROP TABLE target_log;');
  db.exec('ALTER TABLE targets DROP COLUMN ratios; DROP TABLE recipes; DROP TABLE repeats; DROP TABLE decisions; DROP TABLE copies; DROP TABLE profile; PRAGMA user_version=2');
  const dump=()=>['owner','targets','foods','entries'].map(table=>db.prepare('SELECT '+(table==='targets'?'id,kcal,protein,carbs,fat,micros':table==='foods'?'id,name,base,kcal,protein,carbs,fat,revision,micros,measure,barcode,source,gtin':table==='entries'?'id,day,meal,foodId,snapshot,amount,unit,revision':'*')+' FROM '+table).all());
  const orig=dump();
  const snapshot=(mode,path,folder)=>execFileSync(process.execPath,['scripts/snapshot.js',mode,path],{env:{...process.env,DODIET_DATA:folder}});
  const second=join(dir,'v2'),third=join(dir,'v3');
  snapshot('backup',join(dir,'old.sqlite'),dir);
  db.close();
  snapshot('restore',join(dir,'old.sqlite'),second);
  db=openDatabase(file(second));
  assert.deepEqual(dump(),orig);
  let run=api(db);
  run('profile','PUT',{...profile,revision:0});
  const recipe=run('recipes','POST',{name:'Test',servings:1,items:[item(food)]});
  run('repeats','POST',{name:'Schedule',start:day,meal,weekdays:[0],active:true,items:[item(recipe,1,0)]});
  run('repeats/1/decide','POST',{day,revision:1,action:'log'});
  const copy={from:day,sourceMeal:meal,day:next,meal,items:[{entryId:2,entryRevision:1}]};
  run('copy','POST',copy);
  legacy(db);
  db.exec('DROP TRIGGER remove_time; DROP TABLE journal; DROP TABLE entry_times; DROP TABLE favorites; DROP TABLE dashboard; DROP TABLE target_log;');
  db.exec('ALTER TABLE targets DROP COLUMN ratios; PRAGMA user_version=3');
  const v3=join(dir,'rev3');
  snapshot('backup',join(dir,'rev3.sqlite'),second);
  db.close();
  snapshot('restore',join(dir,'rev3.sqlite'),v3);
  db=openDatabase(file(v3));
  run=api(db);
  assert.equal(run('targets').ratios,undefined);
  assert.deepEqual(run('profile').settings,profile);
  assert.equal(run('recipes').length,1);
  assert.equal(run('repeats').length,1);
  run('targets','PUT',{...run('targets'),ratios:[20,45,35]});
  const read=()=>['profile','repeats','recipes','diary?day='+day,'diary?day='+next].map(p=>run(p));
  const before=read();
  snapshot('backup',join(dir,'now.sqlite'),v3);
  db.close();
  snapshot('restore',join(dir,'now.sqlite'),third);
  db=openDatabase(file(third));
  run=api(db);
  assert.ok(await verify(owner(db),pw));
  assert.deepEqual(read(),before);
  assert.throws(()=>run('copy','POST',copy),error(409));
  assert.throws(()=>run('repeats/1/decide','POST',{day,revision:1,action:'log'}),error(409));
  db.close();
});
