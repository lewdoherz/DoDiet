// Synthetic browser fixtures only. No production endpoints, credentials or network food lookup.
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { openDatabase,setPassword } from '../lib/db.js';
import { diary } from '../lib/diary.js';
import { shift } from '../public/shared.js';
const output=process.env.DODIET_SCREENSHOTS;
if(output) mkdirSync(output,{recursive:true});
const db=openDatabase(':memory:');
const password=randomBytes(22).toString('hex');
await setPassword(db,password);
const server=createApp(db,{products:async()=>({found:false})}).listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const call=(p,data,method)=>diary(db,method??(data?'PUT':'GET'),new URL('/api/'+p,url),data);
const now=new Date();
const day=new Date(now.getTime()+8*3600000).toISOString().slice(0,10);
const {chromium}=await import(process.env.DODIET_PLAYWRIGHT||'playwright-core');
const browser=await chromium.launch({executablePath:process.env.DODIET_CHROME});
const errors=[];
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const click=(p,name)=>button(p,name).click();
const link=(p,name)=>p.getByRole('link',{name,exact:true}).click();
const field=(p,name)=>p.locator('[name="'+name+'"]').filter({visible:true});
const fill=(p,name,n)=>field(p,name).fill(String(n));
const tab=async(p,name)=>{await link(p,name);await p.locator('main h1').filter({hasText:name}).waitFor();};
async function snap(p,id) {
  await p.evaluate(()=>document.fonts.ready);
  if(output) {
    await p.locator('#toast').filter({hasText:/.+/}).waitFor({state:'hidden'});
    await p.mouse.move(1,1);
  }
  const bad=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open],dialog[open] form,.n-view,.compare-data,.checks,.cart,.batch,.n-bar,.summary,.group-name,.meal,.food-tabs,.day-tools,.readout')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.tagName,e.className,e.scrollWidth,e.clientWidth]));
  assert.deepEqual(bad,[],id+' overflows '+JSON.stringify(bad));
  if(output) await p.screenshot({path:output+'/'+id+'.png',animations:'disabled'});
}
async function device(width,height,colorScheme='light'){
  const p=await browser.newPage({viewport:{width,height},isMobile:width<=450,hasTouch:width<=450,timezoneId:'Asia/Shanghai',colorScheme});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(!r.url().startsWith(url+'/'))errors.push('Unexpected origin');});
  p.setDefaultTimeout(5000);
  await p.goto(url);
  await fill(p,'password',password);
  await click(p,'Sign in');
  await button(p,'Body').waitFor();
  return p;
}

const dialog=(page,selector)=>page.locator('dialog '+selector);
const close=async page=>{await click(page,'Close');await page.locator('dialog').waitFor({state:'hidden'});};

const post=(p,data)=>call(p,data,'POST');
const targets={day:shift(day,-40),kcal:2100,protein:95,carbs:240,fat:68,micros:{fiber:24,iron:9,potassium:2300,calcium:850,c:60},maxima:{sodium:2000}};
call('targets',targets);
const foods=[['173904',70],['171711',100],['170894',140]].map(([foodId,amount])=>({foodId,amount,unit:0}));
const recipe=post('recipes',{name:'Blueberry oat bowl',items:foods,servings:1,yieldG:310});
const portion={foodId:recipe.id,amount:1,unit:1,foodRevision:1};
for(let i=0;i<21;i++) {
  const d=shift(day,-i);
  post('batch',{day:d,action:'add',items:[portion],meal:'Breakfast',time:'08:30'});
  post('batch',{day:d,action:'add',items:[['169757',160],['171477',140],['169967',100]].map(([foodId,amount])=>({foodId,unit:0,amount})),meal:'Lunch'});
  if(i) call('journal',{revision:0,day:d,details:{complete:true}});
}
const entries=()=>call('diary?day='+day).entries;
const closed=p=>p.locator('dialog').waitFor({state:'hidden'});
const seen=(p,s)=>p.locator(s).first().waitFor();
try {
  const phone=await device(390,844),desktop=await device(1440,960,'dark'),small=await device(320,670,'dark');
  await snap(phone,'diary');
  await click(phone,'Vitamins and minerals');
  await phone.locator('.ratios summary').click();
  await snap(phone,'nutrition');
  await phone.getByLabel('Filter nutrients').fill('leucine');
  await phone.locator('[data-micro=leucine]').click();
  await seen(phone,'.n-view progress');await snap(phone,'contributors');
  await click(phone,'Back');await click(phone,'Supplements');
  await phone.getByText(/0 entries/).first().waitFor();
  await close(phone);
  await click(phone,'Nutrition for Lunch');await seen(phone,'[data-micro=iron]');await close(phone);
  await click(phone,'Goal history');await click(phone,'30 days');await seen(phone,'.n-history .n-row');
  await snap(phone,'history');await click(phone,'90 days');await close(phone);
  await click(phone,'Find portions');await seen(phone,'[data-match]');
  await field(phone,'pool').selectOption('recipes');await click(phone,'Find matches');
  await phone.locator('.matches').getByText('Blueberry oat bowl').waitFor();
  await field(phone,'pool').selectOption('all');await fill(phone,'budget',300);await click(phone,'Find matches');
  await phone.locator('.matches [data-match]').first().waitFor();await snap(phone,'ideas');
  await phone.locator('[data-match]').first().click();await seen(phone,'[name=amount]');await close(phone);
  await click(phone,'Customize');await click(phone,'Add group');
  await phone.getByLabel('Meal 5').fill('夜宵');
  await click(phone,'Move group 5 up');
  await phone.getByText('Fats & cholesterol',{exact:true}).click();
  await phone.getByLabel('Pin Saturated fat',{exact:true}).check();
  await phone.getByLabel('Score Saturated fat',{exact:true}).check();
  await click(phone,'Save preferences');await closed(phone);
  await button(phone,'Add food to 夜宵').waitFor();
  await desktop.reload();await button(desktop,'Add food to 夜宵').waitFor();
  await snap(desktop,'desktop');
  await click(phone,'Add food to 夜宵');await click(phone,'Multi-add');
  const pick=async(query,name)=>{
    await dialog(phone,'input[type=search]').fill(query);
    await dialog(phone,'[data-index]').getByText(name,{exact:true}).first().click();
  };
  await pick('xiangjiao','Banana');await pick('鸡蛋','Egg, hard-boiled');
  await click(phone,'Review (2)');await phone.locator('[data-qty="0"]').fill('150');
  await snap(phone,'multi-add');await click(phone,'Add to diary');await closed(phone);
  assert.equal(entries().length,6);assert.equal(entries().at(-2).amount,150);
  await click(phone,'Add food to Dinner');await pick('香蕉','Banana');
  assert.equal(await field(phone,'amount').inputValue(),'150');
  await close(phone);
  await click(phone,'Select entries');await phone.locator('[data-select="4"]').check();
  await phone.locator('[data-select="5"]').check();await click(phone,'Edit');
  await field(phone,'meal').selectOption('Dinner');await fill(phone,'time','20:30');
  await click(phone,'Save changes');await closed(phone);assert.equal(entries().at(-1).time,'20:30');
  await click(phone,'Select entries');await phone.locator('[data-every]').check();
  await click(phone,'Copy');await click(phone,'Copy entries');await closed(phone);
  assert.equal(call('diary?day='+shift(day,1)).entries.length,6);
  await phone.reload();await click(phone,'Select entries');await phone.locator('[data-select="4"]').check();
  await phone.locator('[data-select="5"]').check();await click(phone,'Recipe');await fill(phone,'title','Snack pair');
  await click(phone,'Save recipe');await closed(phone);
  assert.equal(call('recipes/2').items.length,2);
  await link(phone,'Diary');await click(phone,'Edit Blueberry oat bowl');await click(phone,'Expand to ingredients');
  await phone.locator('[data-swap="1"]').click();await phone.getByLabel('Find food').fill('strawberries');
  await phone.locator('[data-pick]').getByText('Strawberries',{exact:true}).click();
  await snap(phone,'ingredients');await click(phone,'Replace entry');await closed(phone);
  assert.equal(entries().length,8);assert.equal(entries().at(-2).food.name,'Strawberries');
  await click(phone,'Undo');await button(phone,'Edit Blueberry oat bowl').waitFor();assert.equal(entries().length,6);
  const swipe=async(dx)=>{
    const entry=phone.locator('[data-entry]').first();
    await entry.dispatchEvent('pointerdown',{pointerType:'touch',isPrimary:true,clientX:180,clientY:100});
    await entry.dispatchEvent('pointerup',{pointerType:'touch',isPrimary:true,clientX:180+dx,clientY:100});
  };
  await swipe(100);await seen(phone,'[data-select]:checked');await close(phone);
  await swipe(-100);await click(phone,'Delete entry');await closed(phone);await click(phone,'Undo');
  await button(phone,'Edit Blueberry oat bowl').waitFor();
  await link(phone,'Targets');await phone.locator('.nutrient-fields summary').click();
  await phone.getByLabel('Find a nutrient field').fill('saturated');
  await fill(phone,'max-saturated','25');await phone.locator('.nutrient-fields').evaluate(e=>e.scrollIntoView({block:'center'}));await snap(phone,'limits');await click(phone,'Save targets');
  await seen(phone,'[data-highlight=saturated]');assert.equal(call('targets').maxima.saturated,25);
  await link(small,'Foods');await click(small,'家常菜');await seen(small,'[data-starter]');
  await snap(small,'cooking');await small.locator('[data-starter="0"]').click();
  await fill(small,'servings',3);await click(small,'Save recipe');await closed(small);
  assert.equal(call('recipes/3').items.length,4);
  await click(small,'Compare');
  for(const [side,q,name] of [[0,'oat bowl','Blueberry oat bowl'],[1,'mǐ fàn','White rice, cooked']]) {
    await small.locator('[data-side="'+side+'"]').click();
    await small.getByLabel('Find food').fill(q);await small.locator('[data-pick]').getByText(name,{exact:true}).first().click();
  }
  await small.locator('[data-qty="1"]').fill('150');
  await snap(small,'compare');await close(small);
  await click(small,'New food');await fill(small,'name','示例饮料');await field(small,'measure').selectOption('ml');
  await field(small,'energyUnit').selectOption('kj');await fill(small,'kcal','418.4');
  for(const [k,n] of Object.entries({protein:5,carbs:15,fat:2})) await fill(small,k,n);
  await snap(small,'label');
  await click(small,'Save food');await closed(small);
  assert.equal(call('foods?filter=custom')[0].kcal,100);
  await link(desktop,'Trends');await field(desktop,'source').selectOption('supplements');
  await desktop.getByText('Energy balance and exports',{exact:false}).waitFor();
  await field(desktop,'source').selectOption('foods');await seen(desktop,'.source-filter');
  assert.deepEqual(errors,[]);
  console.log('Passed desktop, 320 and 390 px nutrition scores, filters, contributors, portions, group preferences, comparison, kJ labels, multi-add, copy, bulk edits, recipe swaps, swipe and undo.');
} finally {
  if(errors.length) console.log(errors);
  await browser.close();server.close();db.close();
}
