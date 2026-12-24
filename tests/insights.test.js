import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openDatabase,setPassword } from '../lib/db.js';
import { diary } from '../lib/diary.js';
import { exportDiary } from '../lib/journal.js';
import { createApp } from '../server.js';
import { lb,inch,shift } from '../public/shared.js';
import { ratePlan,stats,series,period,unitFor } from '../public/metrics.js';

const start='2024-02-29',next=shift(start,1),prev=shift(start,-1);
const profile={age:32,weight:86,height:180,units:'metric',goal:80,sex:'male',activity:2,start,rate:0.65,revision:0};
const fixture=t=>{
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  const call=(p,data,method)=>diary(db,method??(data?'PUT':'GET'),new URL('/api/'+p,'http://local'),data);
  return {db,call};
};
const status=n=>e=>e.status===n;
const write=(call,k,p)=>call(k,p,'POST');
const meal={foodId:'173944',day:start,meal:'Lunch',amount:100,unit:0,time:'11:45'};

test('signed rate, unit equivalence, projected dates, age, safety limits and confirmations',t=>{
  const {call}=fixture(t);
  const plan=ratePlan(profile);
  assert.equal(plan.adjustment,-715);
  assert.equal(plan.target,plan.baseline-715);
  assert.equal(plan.date,shift(start,65));
  assert.equal(plan.review,true);
  const imp=ratePlan({...profile,units:'imperial',weight:86/lb,goal:80/lb,height:180/inch,rate:0.65/lb});
  assert.equal(imp.date,plan.date);
  assert.equal(imp.target,plan.target);
  assert.equal(ratePlan({...profile,rate:0}).target,plan.baseline);
  assert.equal(ratePlan({...profile,goal:86}).date,null);
  assert.equal(ratePlan({...profile,goal:92}).adjustment,715);
  const verified={...profile,eligible:true,review:true};
  for(const patch of [{age:19},{age:80},{height:91},{goal:40},{weight:45},{goal:null},{rate:3},
    {rate:-.5},{rate:false},{rate:null},{rate:0.00001},{start:'2023-02-29'},{adjustment:-1},
    {activity:0},{start:'2199-12-31'},{eligible:false},{review:false},{review:1}]) {
    assert.throws(()=>call('profile',{...verified,...patch}),status(400));
    assert.throws(()=>call('targets',{...call('targets'),day:start,kcal:plan.target,ratePreview:{...verified,...patch}}),status(400));
  }
  assert.equal(call('history?day='+start).revision,0);
  call('profile',verified);
  assert.equal(call('profile').settings.rate,profile.rate);
  assert.equal(call('targets').kcal,2000);
  assert.throws(()=>call('targets',{...call('targets'),kcal:plan.target,day:start,ratePreview:verified}),status(409));
});
test('dated targets, ratio history, manual override and optimistic concurrency',t=>{
  const {call}=fixture(t);
  const original=call('targets'),plan=ratePlan(profile);
  const input={...original,day:start,kcal:plan.target,ratios:[25,30,45],revision:0,ratePreview:{...profile,eligible:true,review:true}};
  assert.throws(()=>call('targets',{...input,kcal:input.kcal+1}),status(400));
  const saved=call('targets',input);
  assert.deepEqual(saved.plan,plan);
  assert.equal(saved.carbs,Math.round(saved.kcal*30/4/10)/10);
  assert.throws(()=>call('targets',input),status(409));
  const later=call('targets',{day:next,revision:1,kcal:2200});
  assert.equal(later.plan,undefined);
  assert.deepEqual(call('diary?day='+prev).targets,original);
  assert.deepEqual(call('diary?day='+start).targets,saved);
  const early=call('targets',{...original,kcal:1900,day:prev,revision:2});
  assert.deepEqual(call('report?from='+prev+'&to='+next).days.map(x=>x.targets),[early,saved,later]);
  assert.equal(call('history?day='+next).dates.length,3);
});
test('daily journal, local meal times, favorites, revisions, frequent foods and original date keys',t=>{
  const {call}=fixture(t);
  const details={weight:88,water:0,bodyFat:24,waist:90,arm:35,hips:97,chest:96,thigh:58,note:'A & B',complete:true};
  const data={details,day:start,revision:0};
  call('journal',data);
  assert.throws(()=>call('journal',data),status(409));
  for(const bad of [{weight:0},{water:-1},{bodyFat:101},{waist:null,arm:0},{note:'a'.repeat(2001)},{complete:1}])
    assert.throws(()=>call('journal',{...data,revision:1,details:bad}),status(400));
  assert.deepEqual(call('diary?day='+start).journal,{details,revision:1});
  assert.equal(call('history?day='+next).latest.kg,88);
  assert.equal(call('history?day='+prev).latest,undefined);
  assert.equal(unitFor('weight',true).scale,lb);
  assert.equal(unitFor('waist',true).scale,inch);
  assert.equal(unitFor('water',true).scale,29.5735295625);
  call('favorites',{id:meal.foodId,favorite:true});
  assert.throws(()=>call('favorites',{id:meal.foodId,favorite:true}),status(409));
  assert.equal(call('foods?filter=favorites')[0].favorite,true);
  assert.throws(()=>write(call,'entries',{...meal,time:'24:01'}),status(400));
  write(call,'entries',meal);write(call,'entries',meal);
  write(call,'entries',{...meal,foodId:'173424'});
  assert.equal(call('foods?filter=frequent')[0].id,meal.foodId);
  assert.equal(call('diary?day='+start).entries[0].time,meal.time);
  call('entries/1',{...meal,revision:1,time:null});
  assert.equal(call('diary?day='+start).entries[0].time,null);
  call('favorites',{id:meal.foodId,favorite:false});
  assert.equal(call('foods?filter=favorites').length,0);
});
test('calendar reports and exports distinguish known zero, unknown, partial and complete days',t=>{
  const {call,db}=fixture(t);
  assert.deepEqual(period(start,'month'),['2024-02-01',start]);
  assert.deepEqual(period('2023-01-01','week'),['2022-12-26','2023-01-01']);
  assert.equal(call('report?from=2024-01-01&to=2024-12-31').days.length,366);
  for(const range of ['from='+next+'&to='+start,'from=2023-02-29&to='+next,'from=1900-01-01&to=2025-01-01'])
    assert.throws(()=>call('report?'+range),status(400));
  const f=(micros,day)=>{
    const food=write(call,'foods',{name:'Test',micros,base:100,kcal:0,protein:0,carbs:0,fat:0});
    write(call,'entries',{...meal,day,foodId:food.id,foodRevision:1});
  };
  call('targets',{...call('targets'),day:prev,micros:{iron:5}});
  call('targets',{...call('targets'),day:next,micros:{iron:12}});
  f({iron:0},prev);f({iron:2},start);f({},start);f({iron:10},next);
  call('journal',{day:prev,details:{complete:true,note:'=1+1',water:0},revision:0});
  call('journal',{day:start,details:{complete:true},revision:0});
  const range='from='+prev+'&to='+shift(next,1);
  const {days}=call('report?'+range);
  assert.deepEqual(series(days,'kcal',1,false),[0,0,0,null]);
  assert.deepEqual(series(days,'iron',1,false),[0,2,10,null]);
  assert.deepEqual(series(days,'iron',7,false),[0,null,5,null]);
  assert.deepEqual(series(days,'iron',7,true),[0,null,null,null]);
  assert.deepEqual(stats(days,'iron',true),{mean:0,count:1,partial:1,eligible:2,below:1,goals:1,gap:5,percent:0});
  const all=stats(days,'iron');
  assert.equal(all.gap,3.5);
  assert.equal(all.percent,1000/17);
  const dump=format=>exportDiary(db,new URLSearchParams(range+'&format='+format)).content;
  const data=JSON.parse(dump('json'));
  assert.equal(data.days[0].entries[0].time,'11:45');
  assert.equal(data.days[3].kcal,null);
  assert.equal(data.units.iron,'mg');
  assert.match(dump('csv'),/"'=1\+1"/);
  assert.match(dump('csv'),/"partial"/);
});
test('dashboard validation and authenticated exports',async t=>{
  const {call,db}=fixture(t);
  const layout=call('report?from='+prev+'&to='+start).layout;
  const chart={keys:['weight','iron'],name:'Progress',pin:true,window:7,style:'line'};
  for(const bad of [{keys:['iron','iron']},{keys:['constructor']},{window:0},{style:'untrusted'},{pin:1},{name:' '}])
    assert.throws(()=>call('dashboard',{...layout,charts:[{...chart,...bad}]}),status(400));
  call('dashboard',{...layout,panels:[],completeOnly:true,charts:[chart]});
  assert.throws(()=>call('dashboard',layout),status(409));
  assert.deepEqual(call('report?from='+prev+'&to='+start).layout.charts,[chart]);
  const server=createApp(db).listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  try {
    for(const path of ['export','report','history','dashboard','journal','favorites'])
      assert.equal((await fetch(url+'/api/'+path)).status,401);
    const password=crypto.randomUUID();
    await setPassword(db,password);
    const login=await fetch(url+'/api/login',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({password})});
    const {nonce}=await login.json();
    for(const type of ['csv','json']){
      const res=await fetch(url+'/api/export?from='+prev+'&to='+next+'&format='+type,{headers:{'X-DoDiet-Session':nonce,cookie:login.headers.get('set-cookie').split(';')[0]}});
      assert.equal(res.status,200);
      assert.match(res.headers.get('content-disposition'),/^attachment/);
      assert.equal(res.headers.get('cache-control'),'no-store');
      assert.doesNotMatch(await res.text(),/digest|owner|password|salt/);
    }
  } finally { server.close(); }
});
