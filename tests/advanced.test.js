import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../lib/db.js';
import {diary} from '../lib/diary.js';
import {readRecipe,pinned,structured} from '../lib/import.js';
import {parseLine,matchUnit} from '../public/recipe-import.js';
import {gaps,matches} from '../public/goals.js';
import {fromLabel} from '../lib/products.js';
import {aliases} from '../lib/aliases.js';
import {shift,portion,splitMacros} from '../public/shared.js';
import {ratePlan} from '../public/metrics.js';

const day='2025-12-29',meal='Breakfast',next=shift(day,1);
const fixture=t=>{
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  return (p,data,method=data?'POST':'GET')=>diary(db,method,new URL('/api/'+p,'http://local'),data);
};
const label={name:'Oats',base:50,kcal:180,carbs:31,protein:6,fat:4,micros:{fiber:5,b5:.7,iodine:0},basis:'total'};
const ingredient={foodId:'c1',foodRevision:1,amount:2,unit:1};
const sample={name:'Morning bowl',items:[ingredient],servings:2,yieldG:300};
const conflict={status:409},bad={status:400};
test('plan and combination snapshots stay separate, editable, skippable and confirmed exactly once',t=>{
  const run=fixture(t);
  run('foods',label);
  const recipe=run('recipes',sample);
  const copy=run('recipes/1/duplicate',{revision:1});
  assert.equal(copy.id,2);
  const combo=run('combos',{name:'Two things',items:[ingredient,{foodId:recipe.id,foodRevision:1,amount:150,unit:0}]});
  const plan={name:'Weekend',meal,day,items:[{keep:0,unit:1,amount:1},{keep:1,unit:1,amount:1}],comboId:combo.id,comboRevision:1};
  run('planned',plan);
  run('combos/1',{name:'Edited',items:[ingredient],revision:1},'PUT');
  assert.throws(()=>run('planned',plan),conflict);
  run('foods/1',{revision:1},'DELETE');
  run('recipes/1',{revision:1},'DELETE');
  assert.equal(run('recipes/2').items[0].food.name,'Oats');
  const view=()=>run('diary?day='+day);
  assert.equal(view().totals.kcal,0);
  assert.equal(view().entries.length,0);
  assert.equal(run('report?from='+day+'&to='+day).days[0].kcal,null);
  assert.equal(view().planned[0].items.length,2);
  run('planned/1',{name:'Moved',meal,day:next,items:plan.items,revision:1},'PUT');
  assert.equal(view().planned.length,0);
  const calendar=run('calendar?day=2026-01-01');
  assert.equal(calendar.from,day);assert.equal(calendar.to,'2026-01-04');
  assert.equal(calendar.items[0].day,next);
  const action={day:next,revision:2,action:'log'};
  for(const other of [{day},{revision:1}]) assert.throws(()=>run('planned/1/decide',{...action,...other}),conflict);
  run('planned/1/decide',action);
  assert.throws(()=>run('planned/1/decide',action),conflict);
  const consumed=run('diary?day='+next);
  assert.equal(consumed.entries.length,2);assert.equal(consumed.totals.kcal,360);
  assert.equal(consumed.totals.micros.net,52);
  run('planned',{name:'Skip',meal,day,items:[{foodId:'173944',unit:0,amount:40}]});
  run('planned/2/decide',{day,revision:1,action:'skip'});
  assert.equal(view().entries.length,0);assert.equal(view().planned.length,0);
});
test('date override > weekday > base, ratio/fixed goals and Goal Rate across year boundaries',t=>{
  const run=fixture(t),before=shift(day,-1),later=shift(day,7);
  const p={units:'metric',age:30,height:185,weight:92,sex:'male',activity:2,goal:84,rate:0.5,start:before,eligible:true,review:true,revision:0};
  const plan=ratePlan(p),ratios=[20,50,30];
  run('targets',{day:before,kcal:plan.target,ratios,ratePreview:p},'PUT');
  const get=d=>run('diary?day='+d).targets;
  const cycle={training:2400,rest:1900,week:['base','training','rest','base','base','rest','rest']};
  const special={mode:'auto',kcal:null};
  const save=(date,change,revision=run('history?day='+date).revision)=>run('cycle',{day:date,cycle,special,revision,...change},'PUT');
  save(day);
  assert.equal(get(day).kcal,2400);assert.equal(get(day).plan.adjustment,-550);
  assert.equal(get(next).kcal,1900);
  assert.equal(get(before).kcal,plan.target);
  assert.throws(()=>save(day,{},1),conflict);
  assert.throws(()=>save(next,{special:{mode:'custom',kcal:-1}}),bad);
  assert.throws(()=>save(next,{cycle:{...cycle,week:['rest']}}),bad);
  save(next,{special:{mode:'custom',kcal:2200}});
  save(later,{cycle:{...cycle,training:2500}});
  assert.equal(get(next).kcal,2200);assert.equal(get(day).kcal,2400);assert.equal(get(later).kcal,2500);
  assert.equal(get(next).protein,splitMacros(2200,ratios)[0]);
  const report=run('report?from='+next+'&to='+later);
  assert.deepEqual(report.days.map(r=>r.targets),report.days.map(r=>get(r.day)));
  save(next,{special:{mode:'base',kcal:null}});
  assert.equal(get(next).kcal,plan.target);
  save(next);assert.equal(get(next).kcal,1900);
  run('targets',{day:next,kcal:2250,ratios:null,protein:140,fat:70,carbs:250},'PUT');
  assert.equal(get(later).protein,140);
  assert.equal(get(later).kcal,2500);
  assert.equal(get(day).plan.adjustment,-550);
});
test('local aliases, actual USDA fields, OFF conversions, declared carbohydrate convention and supplements',t=>{
  const run=fixture(t);
  for(const id of Object.keys(aliases)) {
    const text=aliases[id].split(' ')[0];
    assert.ok(run('foods?q='+encodeURIComponent(text)).some(f=>f.id===id),text);
  }
  for(const q of ['小白菜','上海青','xiaobaicai','shang hai qing'])
    assert.ok(run('foods?q='+encodeURIComponent(q)).some(f=>f.id==='170390'));
  const fruit=run('foods?q=banana')[0];
  assert.equal(fruit.micros.fiber,2.6);assert.equal(fruit.micros.net,20.2);
  assert.equal(fruit.micros.b5,0.334);assert.equal(fruit.micros.choline,9.8);
  const code='012345678905';
  const draft=fromLabel({code,nutriments:{fiber_100g:3,iodine_100g:.00005,biotin_100g:.00001}},code);
  assert.deepEqual(draft.micros,{iodine:50,biotin:10,fiber:3});
  const food=run('foods',label),second=run('foods',{...label,basis:'available'});
  assert.equal(food.micros.net,26);assert.equal(second.micros.net,31);
  for(const data of [{basis:'unknown'},{micros:{net:99}}])
    assert.equal(run('foods',{...label,...data}).micros.net,undefined);
  assert.throws(()=>run('foods',{...label,carbs:3}),bad);
  const dose=run('foods',{name:'Sample dose',base:1,kcal:0,carbs:0,fat:0,protein:0,supplement:true,micros:{iodine:10}});
  assert.equal(run('foods?filter=supplements')[0].id,dose.id);
  assert.equal(portion(dose,1.5,0).micros.iodine,15);
  run('targets',{day,kcal:2150,ratios:[25,45,30],micros:{net:130,fiber:30,sodium:2000}},'PUT');
  run('entries',{...ingredient,meal,day});
  const view=()=>run('diary?day='+day);
  const gap=gaps(view()).find(r=>r.key==='net');
  assert.equal(gap.remaining,78);
  assert.equal(matches([dose,food,fruit],gap).length,2);
  run('entries',{foodId:dose.id,foodRevision:1,amount:1,unit:0,meal,day});
  assert.equal(view().totals.micros.iodine,10);
  assert.equal(view().totals.reported.net,1);
  assert.ok(!gaps(view()).some(r=>['net','fiber','sodium'].includes(r.key)));
});

const html=`<script>throw Error("ignored")</script><script type="application/ld+json">
  {"@graph":[{"@type":["Recipe"],"name":"Soup","recipeYield":"2 servings","recipeIngredient":["3/4 cup rice","豆腐 150克"]}]}</script>`;
const url='https://recipes.example.com/food';
const publicIP='93.184.216.34',resolve=async()=>[publicIP],transport=async()=>({body:html});
test('recipe import reads inert data only, reviews uncertain weights, handles Asian mass and fractions',async()=>{
  const data=await readRecipe(url,{resolve,transport});
  assert.deepEqual(data,{name:'Soup',hint:'2 servings',ingredients:['3/4 cup rice','豆腐 150克']});
  assert.throws(()=>structured('<script type="text/javascript">{"@type":"Recipe"}</script>'));
  assert.throws(()=>structured(JSON.stringify({'@type':'Recipe',recipeIngredient:Array(101).fill('rice')})));
  const [a,b]=data.ingredients.map(parseLine),food={units:[['g',1],['cup',123]]};
  assert.deepEqual(matchUnit(food,a),{unit:1,amount:.75});
  assert.equal(b.query,'豆腐');assert.deepEqual(matchUnit(food,b),{unit:0,amount:150});
  assert.equal(parseLine('1½ kg rice').amount,1500);
  assert.equal(parseLine('1 1/2 oz cheese').amount,42.524285);
  for(const line of ['3 tomatoes','100 ml broth','a pinch','1/0 cup rice','1-2 kg rice'])
    assert.equal(matchUnit(food,parseLine(line)),null);
});
test('public HTTPS only, every redirect revalidated, mixed DNS rejected, pinned connections, time and size bounds',async()=>{
  let used=0;
  const deny=async()=>{used++;throw Error('Unexpected connection');};
  for(const raw of ['file:///local','http://host.example.com','https://127.0.0.1/','https://[::1]','https://localhost/',
    'https://user@recipes.example.com/','https://recipes.example.com:8080/','https://0x7f000001/'])
    await assert.rejects(readRecipe(raw,{resolve,transport:deny}),bad);
  for(const ip of ['127.0.0.1','10.1.2.3','100.64.0.1','169.254.169.254','172.16.8.2','192.168.1.2','::1','::ffff:10.0.0.1','0.0.0.0','224.0.0.1'])
    await assert.rejects(readRecipe(url,{resolve:async()=>[publicIP,ip],transport:deny}),bad);
  assert.equal(used,0);
  let count=0;
  await assert.rejects(readRecipe(url,{resolve:async()=>[count++?'127.0.0.1':publicIP],
    transport:async(target,ip)=>{assert.equal(ip,publicIP);return {location:'/redirect'};}}),bad);
  assert.equal(count,2);
  pinned(publicIP)('recipes.example.com',{all:true},(err,rows)=>assert.deepEqual(rows,[{address:publicIP,family:4}]));
  for(const opts of [
    {transport:async()=>({location:url})},{transport:async()=>({body:html+' '.repeat(1048576)})},
    {resolve:()=>new Promise(()=>{}),timeout:20},{transport:()=>new Promise(()=>{}),timeout:20}])
    await assert.rejects(readRecipe(url,{resolve,transport,...opts}),{status:422});
});
