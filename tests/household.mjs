// Isolated Chrome contexts on loopback. No real accounts, product lookup or website requests.
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {openDatabase,setPassword} from '../lib/db.js';
import {createApp} from '../server.js';
import {diary} from '../lib/diary.js';
import {structured} from '../lib/import.js';
import {shift} from '../public/shared.js';
const {chromium}=await import(process.env.DODIET_PLAYWRIGHT||'playwright-core');
const output=process.env.DODIET_SCREENSHOTS;
if(output) mkdirSync(output,{recursive:true});
const db=openDatabase(':memory:'),password=randomUUID(),memberPass=randomUUID();
await setPassword(db,password);
const server=createApp(db,{recipeReader:async url=>structured(url==='https://cook.example.org/soup'?
  '<script type="application/ld+json">{"@type":"Recipe","name":"Ginger rice bowl","recipeYield":"2 servings","recipeIngredient":["180 g rice","小白菜 80克","1/2 tbsp ginger"]}</script>':'')}).listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const run=(path,data,method=data?'POST':'GET')=>diary(db,method,new URL('/api/'+path,url),data);
const browser=await chromium.launch({executablePath:process.env.DODIET_CHROME});
const issues=[];
async function device(width,height,colorScheme='light') {
  const p=await browser.newPage({viewport:{width,height},colorScheme,isMobile:width<500,hasTouch:width<500,timezoneId:'Asia/Shanghai'});
  p.setDefaultTimeout(4500);
  p.on('pageerror',e=>issues.push(e.message));
  p.on('request',r=>{if(!r.url().startsWith(url+'/')) issues.push('Unexpected request');});
  await p.goto(url);
  await p.locator('.login').waitFor();
  return p;
}
const click=(p,name)=>p.getByRole('button',{name,exact:true}).click();
const link=(p,name)=>p.getByRole('link',{name,exact:true}).click();
const field=(p,name)=>p.locator('[name="'+name+'"]').filter({visible:true});
const fill=(p,k,v)=>field(p,k).fill(String(v));
const title=(p,name)=>name==='Food diary'?p.locator('.meal').first().waitFor():p.getByRole('heading',{name,exact:true}).waitFor();
const close=p=>click(p,'Close');
const done=async(p,name)=>{await click(p,name);await p.locator('dialog').waitFor({state:'hidden'});};
async function snap(p,name) {
  await p.evaluate(()=>document.fonts.ready);
  const overflow=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open],dialog[open] form,.agenda,.calendar,.week-grid,.menu:not([hidden]),.plan-actions,.food-tabs,.summary,.meal-option')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.tagName,e.className,e.clientWidth,e.scrollWidth]));
  assert.deepEqual(overflow,[],name+' overflows '+JSON.stringify(overflow));
  if(output) {
    await p.locator('#toast').filter({hasText:/.+/}).waitFor({state:'hidden'});
    await p.mouse.move(1,1);
    await p.screenshot({path:output+'/'+name+'.png',animations:'disabled'});
  }
}
async function signIn(p,username,pass) {
  await fill(p,'username',username);await fill(p,'password',pass);await click(p,'Sign in');
  await title(p,'Food diary');
}
async function signOut(p) {
  await click(p,'Account');await click(p,'Sign out');await title(p,'Welcome back');
}
try {
  const owner=await device(1440,960),phone=await device(390,844,'dark'),small=await device(320,700);
  await signIn(owner,'',password);
  await click(owner,'Account');await click(owner,'Family accounts');
  await fill(owner,'username','sam');await click(owner,'Create invitation');
  const invite=await owner.locator('.private-code code').textContent();
  await click(owner,'Done');await owner.locator('.people b').waitFor();await close(owner);
  await click(small,'Use invitation');
  await fill(small,'username','sam');await fill(small,'code',invite);await fill(small,'password',memberPass);await fill(small,'confirm',memberPass);
  await click(small,'Activate account');await title(small,'Save your recovery code');
  const recovery=await small.locator('.private-code code').textContent();
  await click(small,'Done');await title(small,'Food diary');
  await click(small,'Account');assert.equal(await small.locator('#family').count(),0);
  await click(small,'Sign out');await title(small,'Welcome back');
  await click(small,'Use recovery code');await fill(small,'username','sam');await fill(small,'code',recovery);
  const changed=randomUUID();
  await fill(small,'password',changed);await fill(small,'confirm',changed);
  await click(small,'Reset password');await title(small,'Save your recovery code');await click(small,'Done');
  await click(small,'Account');await click(small,'Password & recovery');
  await fill(small,'current',changed);await fill(small,'password',memberPass);await fill(small,'confirm',memberPass);
  await click(small,'Update password');await title(small,'Save your recovery code');await click(small,'Done');
  await signOut(small);await signIn(small,'sam',memberPass);
  console.log('Passed invitations, activation, recovery rotation, sign-out and member login.');
  await signIn(phone,'owner',password);
  const date=await phone.locator('.mobile-date input').inputValue();
  const today=()=>run('diary?day='+date);
  run('targets',{day:date,kcal:2200,ratios:[25,45,30],micros:{fiber:30,net:230,b5:5,choline:400}},'PUT');
  await link(phone,'Foods');await click(phone,'Import recipe');
  await fill(phone,'url','https://cook.example.org/missing');
  await click(phone,'Review ingredients');await phone.locator('.importer .error').filter({hasText:'Paste'}).waitFor();
  await fill(phone,'url','https://cook.example.org/soup');
  await click(phone,'Review ingredients');
  await phone.locator('.matches button').filter({hasText:'White rice, cooked'}).first().click();
  assert.equal(await field(phone,'amount').inputValue(),'180');
  await click(phone,'Use portion');
  await phone.locator('.matches button').filter({hasText:'小白菜'}).first().click();
  await snap(phone,'import-review');
  await click(phone,'Use portion');
  await phone.locator('.matches button').filter({hasText:/Ginger root, raw/i}).first().click();
  await field(phone,'unit').selectOption('0');await fill(phone,'amount',8);
  await click(phone,'Use portion');await title(phone,'New recipe');
  assert.equal(await field(phone,'servings').inputValue(),'2');
  await fill(phone,'yieldG',260);await click(phone,'Scale batch');
  assert.equal(await field(phone,'yieldG').inputValue(),'520');
  assert.equal(await field(phone,'servings').inputValue(),'4');
  await done(phone,'Save recipe');
  await click(phone,'Edit Ginger rice bowl');await click(phone,'Duplicate');
  await phone.locator('input[value="Ginger rice bowl · copy"]').waitFor();
  await fill(phone,'title','Lunch box');await done(phone,'Save recipe');
  assert.equal(run('recipes').length,2);
  await link(owner,'Foods');await click(owner,'Import recipe');
  await fill(owner,'lines','2 scoops unknown special\n25 g oats');
  await click(owner,'Review ingredients');await owner.locator('.matches p').waitFor();
  await click(owner,'Save a missing food');
  await fill(owner,'name','Sample blend');
  for(const [key,val] of Object.entries({base:20,kcal:90,protein:4,carbs:14,fat:2})) await fill(owner,key,val);
  await click(owner,'Save food');await owner.locator('.matches button').filter({hasText:'Sample blend'}).click();
  assert.equal(await field(owner,'amount').inputValue(),'');
  await field(owner,'unit').selectOption('1');await fill(owner,'amount',2);await click(owner,'Use portion');
  await owner.locator('.matches button').filter({hasText:'Rolled oats, dry'}).first().click();
  await click(owner,'Use portion');await fill(owner,'title','Pasted recipe');await done(owner,'Save recipe');
  console.log('Passed structured URL, failure, paste, missing food, unit review, scale and duplication.');
  await click(phone,'Saved meals');await click(phone,'New combination');
  await fill(phone,'title','Rice bowl & fruit');
  for(const [name,amount] of [['Ginger rice bowl',1],['Banana',110]]) {
    await click(phone,'Add item');await phone.locator('.lookup-item input').fill(name);
    await phone.locator('[data-use]').getByText(name,{exact:true}).first().click();
    await phone.getByLabel('Amount for '+name,{exact:true}).fill(String(amount));
  }
  await click(phone,'Save combination');await phone.locator('[data-use-combo]').first().click();
  await field(phone,'meal').selectOption('Lunch');await click(phone,'Save plan');await title(phone,'Meal planner');
  await phone.locator('[data-review]').waitFor();
  assert.equal(today().entries.length,0);
  await click(phone,'Edit plan Rice bowl & fruit');await fill(phone,'title','Ginger bowl & banana');
  await click(phone,'Save plan');await phone.locator('[data-review]').waitFor();
  const combo=run('combos')[0];
  for(const offset of [-2,1,2,3]) run('planned',{day:shift(date,offset),name:'Fruit bowl',meal:'Breakfast',items:[{foodId:'171711',amount:90,unit:0}]});
  run('planned',{day:date,name:'Dinner prep',meal:'Dinner',items:[{foodId:'r2',amount:1,unit:1,foodRevision:2}]});
  assert.equal(combo.items.length,2);
  await click(phone,'Later week');await click(phone,'Earlier week');
  await phone.locator('[data-review]').first().waitFor();
  await snap(phone,'meal-planner');
  await phone.locator('[data-review]').first().click();await click(phone,'Log meal');
  await title(phone,'Meal planner');await close(phone);
  assert.equal(today().entries.length,2);
  await link(phone,'Diary');await phone.locator('[data-planned]').first().click();await done(phone,'Skip this date');
  assert.equal(today().planned.length,0);
  await link(small,'Foods');await click(small,'Recipes');
  await small.locator('.results p').waitFor();
  await click(small,'Saved meals');await small.locator('.agenda p').waitFor();
  await snap(small,'empty-combos');await close(small);
  console.log('Passed meal combinations, calendar, plan editing, explicit log/skip and isolated member view.');
  await link(phone,'Targets');await phone.locator('[data-cycle]').click();
  await fill(phone,'training',2450);await fill(phone,'rest',2050);
  for(let i=0;i<7;i++) await field(phone,'day'+i).selectOption(i%2?'training':'rest');
  await field(phone,'mode').selectOption('custom');await phone.locator('dialog [name=kcal]').fill('2320');
  await snap(phone,'target-week');
  await done(phone,'Save schedule');
  await phone.locator('[data-cycle]').filter({hasText:'2,320'}).waitFor();
  assert.equal(today().targets.kcal,2320);
  await link(phone,'Foods');await click(phone,'Supplements');await click(phone,'Supplement');
  await fill(phone,'name','Sample tablet');
  for(const k of ['kcal','carbs','protein','fat']) await fill(phone,k,0);
  await phone.locator('.nutrient-fields summary').click();
  await fill(phone,'micro-iodine',50);await fill(phone,'micro-b5',1);
  await done(phone,'Save food');await phone.locator('[data-index]').filter({hasText:'Sample tablet'}).click();
  await fill(phone,'amount','0.5');await done(phone,'Add to diary');
  assert.equal(today().totals.micros.iodine,25);
  await link(phone,'Diary');await phone.locator('.entry').first().waitFor();await snap(phone,'phone-diary');await click(phone,'Vitamins and minerals');await click(phone,'Food ideas for your goals');
  await phone.locator('[data-choice]').first().waitFor();await snap(phone,'food-ideas');
  await phone.locator('[data-choice]').first().click();await title(phone,'Log food');await close(phone);
  await link(owner,'Diary');await title(owner,'Food diary');await snap(owner,'desktop-diary');
  await link(owner,'Foods');await click(owner,'All foods');await owner.getByRole('searchbox').fill('豆腐');
  await owner.locator('.food-result').filter({hasText:'豆腐'}).first().waitFor();await snap(owner,'chinese-search');
  await link(small,'Diary');await title(small,'Food diary');await snap(small,'small-diary');
  await link(small,'Targets');await small.locator('[data-cycle]').click();await snap(small,'small-targets');await close(small);
  await link(small,'Diary');await click(small,'Meal plan');await small.locator('.week-pick button').first().waitFor();await snap(small,'small-planner');
  assert.deepEqual(issues,[]);
  console.log('Passed date and weekday targets, supplements, food ideas, multilingual search and layouts at 320/390/1440 px.');
} finally {
  await browser.close(); server.close();db.close();
}
