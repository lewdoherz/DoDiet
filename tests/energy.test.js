import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../lib/db.js';
import {diary} from '../lib/diary.js';
import {exportDiary} from '../lib/journal.js';
import {estimate,lb,shift} from '../public/shared.js';
import {ratePlan,unitFor,series} from '../public/metrics.js';
import {projection,adaptiveEstimate} from '../public/balance.js';

const day='2024-03-01',prev=shift(day,-1),next=shift(day,1);
const profile={sex:'male',age:39,units:'metric',weight:80,height:180,goal:79,activity:1,revision:0};
const n=estimate(profile);
const preview={...profile,start:day,eligible:true,rate:.35,review:true};
const plan=ratePlan(preview);
const settings={day,revision:0,profileRevision:1,source:'profile',percent:50};
const sport={day,revision:0,name:'Cycle',extra:true,kcal:300};
const target={day,ratios:[25,45,30],micros:{iron:8},ratePreview:preview,kcal:plan.target};
const status=n=>e=>e.status===n;
function fixture(t) {
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  const call=(path,data,method)=>diary(db,method??(data?'PUT':'GET'),new URL('/api/'+path,'http://local'),data);
  const daily=(d=day)=>call('diary?day='+d);
  const post=(path,data)=>call(path,data,'POST');
  const info=()=>call('energy?day='+day);
  return {db,call,daily,post,info};
}

test('date-effective sources, logged versus missing calories, exercise revisions, overlap and fixed overrides',t=>{
  const {call,daily,post,info}=fixture(t);
  assert.equal(daily().energy.spent,null);
  assert.equal(daily().energy.balance,null);
  post('activity',sport);
  assert.equal(daily().targets.kcal,2000);
  assert.throws(()=>post('activity',sport),status(409));
  for(const patch of [{name:''},{day:'2025-02-29'},{extra:1},{kcal:1.25},{kcal:0},{kcal:20001}])
    assert.throws(()=>post('activity',{...sport,revision:1,...patch}),status(400));
  call('profile',profile);
  assert.throws(()=>call('energy',{...settings,revision:1,profileRevision:0}),status(409));
  call('energy',{...settings,revision:1});
  assert.equal(daily(prev).energy.spent,null);
  assert.equal(daily().energy.baseline,n.kcal);
  assert.equal(daily().energy.resting+daily().energy.usual,n.kcal);
  assert.equal(daily().energy.spent,n.kcal+300);
  assert.equal(daily().targets.kcal,2150);
  assert.equal(daily().energy.balance,null);
  post('activity',{...sport,revision:2,extra:false});
  assert.equal(daily().energy.included,300);
  assert.equal(daily().energy.credit,150);
  call('profile',{...profile,revision:1,weight:87});
  assert.equal(daily().energy.baseline,n.kcal);
  const zero=post('foods',{name:'Empty',base:100,kcal:0,protein:0,carbs:0,fat:0});
  post('entries',{day,foodId:zero.id,foodRevision:1,meal:'Lunch',amount:100,unit:0});
  assert.equal(daily().energy.balance,-n.kcal-300);
  assert.equal(daily().energy.remaining,2150);
  const cycle={training:2700,rest:1900,week:Array(7).fill('training')};
  const set=(revision,mode)=>call('cycle',{day,cycle,special:{mode,kcal:mode==='custom'?2400:null},revision});
  for(const [i,[mode,kcal]] of [['auto',2700],['rest',1900],['custom',2400],['base',2000]].entries()) {
    set(i,mode);
    assert.equal(daily().targets.kcal,kcal);
    assert.equal(daily().energy.credit,0);
    assert.equal(info().days.at(-1).energy.budget,kcal);
  }
  call('activity/1',{...sport,day:prev,kcal:400,revision:3});
  assert.equal(daily().energy.extra,0);
  assert.equal(info().recent[0].day,prev);
  call('activity/1',{revision:4},'DELETE');
  assert.equal(daily(prev).energy.extra,null);
  assert.throws(()=>call('activity/1',{revision:4},'DELETE'),status(409));
  call('energy',{...settings,day:next,revision:5,source:'off'});
  assert.equal(daily(next).energy.spent,null);
  assert.equal(daily().energy.spent,n.kcal);
});
test('Goal Rate uses unadjusted expenditure and adjusts ratio targets once, including legacy snapshots',t=>{
  const {db,call,daily,post}=fixture(t);
  call('targets',target);
  post('activity',sport);
  call('energy',{...settings,source:'keep',revision:1});
  const {energy:e,targets:b}=daily();
  assert.equal(e.baseline,plan.baseline);
  assert.equal(e.resting,n.resting);
  assert.equal(e.spent,n.kcal+sport.kcal);
  assert.equal(b.kcal,plan.target+150);
  assert.throws(()=>call('targets',{...b,day}),status(400));
  assert.equal(b.protein,Math.round(b.kcal*.25/4*10)/10);
  assert.equal(call('history?day='+day).targets.kcal,plan.target);
  assert.equal(call('report?from='+day+'&to='+next).days[0].targets.kcal,b.kcal);
  db.exec("UPDATE target_log SET settings=json_remove(settings,'$.planEnergy')");
  assert.equal(daily().energy.resting,null);
  assert.equal(daily().energy.spent,e.spent);
  call('targets',{day:next,kcal:2300});
  assert.equal(daily(next).energy.projected,null);
  assert.equal(daily(next).energy.baseline,null);
});
test('calendar projections stop at goal, replacement or end, measurement smoothing uses prior six dates and gaps',t=>{
  const {call}=fixture(t);
  assert.equal(projection(plan,prev),null);
  assert.equal(projection(plan,day),80);
  assert.equal(projection(plan,shift(day,7)),79.65);
  assert.equal(projection(plan,plan.date),79);
  assert.equal(projection(plan,shift(plan.date,1)),null);
  assert.equal(projection(ratePlan({...preview,goal:81,rate:.4}),shift(day,18)),81);
  assert.equal(projection(ratePlan({...preview,goal:80}),next),80);
  assert.equal(unitFor('projected',true).scale,lb);
  call('targets',target);
  const second={...preview,weight:78,goal:79,start:next};
  call('targets',{...target,day:next,ratePreview:second,kcal:ratePlan(second).target});
  for(const [i,weight,complete] of [[-7,70,true],[-6,79,false],[-4,81,true],[0,80,true],[2,82,false]])
    call('journal',{day:shift(day,i),revision:0,details:{weight,complete}});
  const {days}=call('report?from='+day+'&to='+shift(day,2));
  assert.deepEqual(series(days,'smoothed',1,false),[80,null,81]);
  assert.deepEqual(series(days,'smoothed',1,true),[80.5,null,null]);
  assert.deepEqual(series(days,'projected',7,false),[80,78,78.05]);
  assert.deepEqual(series(days,'weight',1,false),[80,null,82]);
});
function seed({call,post},kcal=2400) {
  call('targets',target);
  call('profile',profile);
  const food=post('foods',{name:'Sample',kcal,base:1000,protein:125,carbs:300,fat:80});
  for(let i=28;i>0;i--){
    const key=shift(day,-i);
    call('journal',{day:key,details:{weight:80+i*.01,complete:true},revision:0});
    post('entries',{day:key,meal:'Dinner',foodId:food.id,foodRevision:1,amount:1000,unit:0});
  }
}
test('adaptive review requires eligible evidence, detects stale or altered previews and avoids stacking activity',t=>{
  const {info,call,daily,post}=fixture(t);
  assert.ok(info().estimate.error);
  seed({call,post});
  post('activity',sport);
  call('energy',{...settings,revision:1});
  const a=info();
  assert.equal(a.estimate.kcal,2477);
  assert.equal(a.estimate.intake,2400);
  assert.equal(a.estimate.alternate,2477);
  const apply=({revision,stamp,estimate})=>({revision,day,stamp,kcal:estimate.kcal,reviewed:true,eligible:true});
  for(const patch of [{reviewed:false},{eligible:false},{kcal:2600},{stamp:'stale'}])
    assert.throws(()=>post('adaptive',{...apply(a),...patch}),e=>[400,409].includes(e.status));
  const edit={day:prev,details:{weight:80.02,complete:false},revision:1};
  call('journal',edit);
  assert.throws(()=>post('adaptive',apply(a)),status(409));
  assert.equal(info().estimate.complete,27);
  call('journal',{...edit,details:{weight:80.01,complete:true},revision:2});
  const b=info();
  post('adaptive',apply(b));
  assert.throws(()=>post('adaptive',apply(b)),status(409));
  assert.equal(daily().targets.plan,undefined);
  assert.equal(daily().energy.credit,0);
  assert.equal(daily().targets.kcal,2477);
  assert.equal(daily().targets.micros.iron,8);
  assert.equal(daily().targets.protein,154.8);
  assert.equal(daily().energy.spent,n.kcal+300);
  assert.equal(daily(next).targets.adaptive.day,day);
  assert.equal(daily(prev).targets.kcal,2000);
  call('targets',{day:next,kcal:2477,clearPlan:true});
  assert.equal(daily(next).targets.adaptive,undefined);
});
test('adaptive coverage and safety reject missing weeks, unsuitable profiles, erratic data and out-of-bounds results',t=>{
  const {call,post,info}=fixture(t);
  seed({call,post},1100);
  const a=info();
  assert.ok(a.estimate.error);
  assert.throws(()=>post('adaptive',{day,stamp:a.stamp,kcal:a.estimate.kcal,revision:0,reviewed:true,eligible:true}),status(400));
  const days=Array.from({length:28},(_,i)=>({kcal:2400,count:1,details:{complete:true,weight:80+i*.01}}));
  assert.equal(adaptiveEstimate(days,profile).kcal,2323);
  for(const p of [null,{...profile,age:19},{...profile,weight:42}]) assert.ok(adaptiveEstimate(days,p).error);
  days[0].hasFood=false;
  assert.equal(adaptiveEstimate(days,profile).complete,27);
  days[0].hasFood=true;
  days[13].details.weight=88;
  assert.ok(adaptiveEstimate(days,profile).error);
  days[13].details.weight=50;
  assert.ok(adaptiveEstimate(days,profile).error);
  for(let i=0;i<5;i++) delete days[i].details.weight;
  assert.deepEqual(adaptiveEstimate(days,profile).weeks,[2,7,7,7]);
  assert.ok(adaptiveEstimate(days,profile).error);
  assert.equal(call('energy?day=1900-01-01').estimate.complete,0);
});
test('adaptive preview is revalidated across scheduled dates, pending target changes and cleared plans',t=>{
  const {call,post,daily,info}=fixture(t);
  seed({call,post});
  const a=info();
  const eligible={day,revision:0,stamp:a.stamp,kcal:a.estimate.kcal,eligible:true,reviewed:true};
  call('targets',{...target,day:next,kcal:2300,ratePreview:null});
  assert.throws(()=>post('adaptive',eligible),status(409));
  const cycle={week:Array(7).fill('base'),training:2500,rest:2100};
  call('cycle',{day,revision:2,cycle,special:{mode:'training',kcal:null}});
  const b=info();
  assert.match(b.estimate.error,/schedule/);
  assert.throws(()=>post('adaptive',{...eligible,stamp:b.stamp}),status(400));
  call('cycle',{day,revision:3,cycle,special:{mode:'auto',kcal:null}});
  const c=info();
  assert.equal(c.next,next);
  post('adaptive',{...eligible,stamp:c.stamp});
  assert.equal(daily().energy.spent,n.kcal);
  assert.equal(daily().energy.source,'Saved profile');
  assert.equal(daily(next).targets.kcal,2300);
  assert.equal(daily(next).targets.adaptive,undefined);
});

test('overnight fasts use absolute elapsed time and end offset, reject overlaps and replays, allow corrections and adjacent intervals',t=>{
  const {db,post,call,daily}=fixture(t);
  const start=Date.parse('2024-02-29T13:15Z'),end=start+12*3600000;
  const past={action:'edit',start,end,offset:480,revision:0};
  for(const patch of [{end:start},{offset:900},{end:Date.now()+999999},{end:null}])
    assert.throws(()=>post('fasts',{...past,...patch}),status(400));
  post('fasts',past);
  assert.throws(()=>post('fasts',past),status(409));
  assert.equal(daily().energy.fastHours,12);
  assert.equal(daily(prev).energy.fastHours,null);
  assert.throws(()=>post('fasts',{...past,revision:1}),status(400));
  post('fasts',{...past,revision:1,start:end,end:end+3600000});
  assert.equal(daily().energy.fastHours,13);
  call('fasts/1',{...past,start:start+1000,offset:-240,revision:2});
  assert.equal(call('fasts').items.at(-1).offset,480);
  call('fasts/1',{revision:3},'DELETE');
  post('fasts',{action:'start',revision:4,offset:0});
  assert.throws(()=>post('fasts',{action:'start',revision:5,offset:0}),status(400));
  call('fasts/3',{action:'edit',start:Date.now()-90000,end:null,offset:-240,revision:5});
  call('fasts/3',{action:'stop',revision:6,offset:-240});
  assert.throws(()=>call('fasts/3',{action:'stop',revision:7,offset:-240}),status(409));
  assert.equal(call('fasts').items[0].end!==null,true);
  post('activity',{...sport,revision:7,name:'=SUM(1)'});
  const dump=format=>exportDiary(db,new URLSearchParams({from:day,to:day,format})).content;
  assert.equal(JSON.parse(dump('json')).days[0].fasts.length,1);
  assert.match(dump('csv'),/"'=SUM/);
  assert.match(dump('csv'),/fastHours_h/);
});
