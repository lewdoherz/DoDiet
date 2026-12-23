// Synthetic browser fixtures only. No production endpoints, credentials or network food lookup.
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';
import { openDatabase,setPassword } from '../lib/db.js';
import { diary } from '../lib/diary.js';
import { shift } from '../public/shared.js';
import { ratePlan } from '../public/metrics.js';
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
const start=shift(day,-50);
const profile={units:'metric',weight:86,height:180,goal:78,age:32,sex:'male',activity:2,rate:.65,start,review:true,eligible:true,revision:0};
const plan=ratePlan(profile);
call('targets',{...call('targets'),kcal:plan.target,ratios:[25,45,30],micros:{iron:14,calcium:800,c:80},ratePreview:profile,day:start});
call('profile',profile);
for(let i=1;i<=49;i++){
  const key=shift(day,-i);
  if(i===11) continue;
  call('journal',{day:key,revision:0,details:{weight:+(82+i*.07+.44*Math.sin(i)).toFixed(1),water:1700+100*(i%6),waist:84+i*.04,
    bodyFat:19+i*.02,complete:i%5!==0}});
  for(const [foodId,meal,time,g] of [['173904','Breakfast','07:45',90],['171711','Breakfast','07:45',110],
    ['171477','Lunch','12:10',225],['168878','Lunch','12:10',290],['175168','Dinner','19:15',190],
    ['170379','Dinner','19:15',140],['170567','Snacks','15:00',60],['170894','Snacks','15:00',180]]) {
    call('entries',{day:key,meal,foodId,time,amount:Math.round(g*(1+.12*Math.sin(i*.75))),unit:0},'POST');
  }
}
const {chromium}=await import(process.env.DODIET_PLAYWRIGHT||'playwright-core');
const browser=await chromium.launch({executablePath:process.env.DODIET_CHROME});
const errors=[];
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const click=(p,name)=>button(p,name).click();
const link=(p,name)=>p.getByRole('link',{name,exact:true}).click();
const field=(p,name)=>p.locator('[name="'+name+'"]').filter({visible:true});
const fill=(p,name,n)=>field(p,name).fill(String(n));
const save=async(p,name)=>{await click(p,name);await p.locator('dialog').waitFor({state:'hidden'});};
const tab=async(p,name)=>{await link(p,name);await p.locator('main h1').filter({hasText:name}).waitFor();};
async function snap(p,id) {
  await p.evaluate(()=>document.fonts.ready);
  if(output) {
    await p.locator('#toast').filter({hasText:/.+/}).waitFor({state:'hidden'});
    await p.mouse.move(1,1);
  }
  const bad=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open],dialog[open] form,.insight,.report-tools,.food-tabs,.day-tools,.readout')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.tagName,e.className,e.scrollWidth,e.clientWidth]));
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
try {
  const p=await device(390,860),desktop=await device(1360,960);
  await click(p,'Water');
  await click(p,'+250 ml');await click(p,'+500 ml');
  await field(p,'units').selectOption('imperial');
  assert.ok(+await field(p,'water').inputValue()>25);
  await save(p,'Save water');
  await click(desktop,'Body');await fill(desktop,'weight',81);await click(desktop,'Save measurements');
  await desktop.getByText(/Changed on another device/).waitFor();
  await click(desktop,'Close');
  await click(p,'Body');
  await fill(p,'weight',81.9);await fill(p,'bodyFat',18.9);await fill(p,'chest',96);
  await field(p,'units').selectOption('imperial');
  assert.ok(+await field(p,'weight').inputValue()>180);
  await field(p,'units').selectOption('metric');
  await snap(p,'measurements');
  await save(p,'Save measurements');
  await click(p,'Daily notes');await fill(p,'note','Afternoon walk <test>');
  await save(p,'Save note');
  await click(p,'Finish');await save(p,'Mark complete');
  await click(p,'Done');await save(p,'Mark incomplete');
  assert.deepEqual(call('diary?day='+day).journal.details,{weight:81.9,water:750,bodyFat:18.9,chest:96,complete:false,note:'Afternoon walk <test>'});
  await tab(p,'Foods');
  await click(p,'Frequent');await click(p,'Favorite Rolled oats, dry');
  await p.locator('[data-fav][aria-pressed=true]').waitFor();
  await click(p,'Favorites');await p.getByText('Your favorites').waitFor();
  await p.getByText('Rolled oats, dry',{exact:true}).click();
  await fill(p,'amount',75);await fill(p,'time','08:30');await field(p,'meal').selectOption('Breakfast');
  await save(p,'Add to diary');
  await click(p,'Edit Rolled oats, dry');
  await fill(p,'time','08:20');await save(p,'Save changes');
  await p.getByText(/08:20/).waitFor();
  await snap(p,'journal');
  await click(p,'Body');await click(p,'View weight history');
  await p.locator('.daily-values[open]').waitFor();
  assert.equal(await p.getByLabel('Metric',{exact:true}).inputValue(),'weight');
  await click(p,'7 days');await p.locator('[data-period="7"][aria-pressed=true]').waitFor();
  await tab(p,'Targets');await click(p,'Goal Rate');
  await fill(p,'rate',.6);
  assert.ok(await button(p,'Apply to target preview').isDisabled());
  await click(p,'Increase rate');
  await field(p,'eligible').check();await field(p,'review').check();
  await click(p,'Decrease rate');
  assert.equal(await field(p,'review').isChecked(),false);
  await click(p,'Increase rate');await field(p,'review').check();
  await p.locator('.rate-editor').evaluate(el=>el.closest('dialog').scrollTop=el.offsetTop-70);
  await snap(p,'goal-rate');
  await save(p,'Apply to target preview');
  assert.equal(+await field(p,'kcal').inputValue(),plan.target);
  await click(p,'Save targets');await p.locator('.meals').waitFor();
  assert.equal(call('targets').plan.start,day);
  await tab(p,'Trends');
  await snap(p,'dashboard');
  await click(p,'Charts');await click(p,'New chart');
  await fill(p,'title','Weight & intake');
  await field(p,'firstKey').selectOption('weight');
  await field(p,'secondKey').selectOption('kcal');
  await field(p,'smooth').selectOption('7');
  await snap(p,'chart-editor');
  await save(p,'Save chart');
  await click(p,'Edit Weight & intake');
  await field(p,'smooth').selectOption('1');
  await save(p,'Save chart');
  await click(p,'30 days');await p.locator('[data-period="30"][aria-pressed=true]').waitFor();
  await p.locator('.insight .chart').first().press('ArrowLeft');
  await p.locator('.insight .chart').first().blur();
  await snap(p,'comparison');
  await click(p,'Customize');await p.locator('[name=panels][value=water]').uncheck();
  await save(p,'Save dashboard');
  await click(p,'Reports');await p.getByText('Nutrition report',{exact:true}).waitFor();
  await snap(p,'report');
  for(const n of ['Week','Month','Year']){
    await click(p,n);await p.locator('[data-period="'+n.toLowerCase()+'"][aria-pressed=true]').waitFor();
    await snap(p,'report-'+n);
  }
  await click(p,'Previous period');
  await p.getByText(new RegExp(String(+day.slice(0,4)-1))).first().waitFor();
  await click(p,'Custom');await fill(p,'from',shift(day,-17));await fill(p,'to',day);await save(p,'Show range');
  await p.getByText(/of 18 days logged/).waitFor();
  await field(p,'completeOnly').check();
  await p.getByText('13/13 days').first().waitFor();
  await click(p,'Export');
  for(const type of ['csv','json']){
    const download=p.waitForEvent('download');
    await p.locator('a[download][href$="'+type+'"]').click();
    const file=await download;
    assert.ok(file.suggestedFilename().endsWith('.'+type));await file.delete();
  }
  await click(p,'Close');await click(p,'Dashboard');
  await tab(desktop,'Trends');
  assert.ok(await field(desktop,'completeOnly').isChecked());
  await button(desktop,'Edit Weight & intake').waitFor();
  await snap(desktop,'desktop');
  await desktop.locator('.plot svg').first().hover();
  await desktop.locator('.readout button').first().click();
  await desktop.locator('.meals').waitFor();
  await p.reload();await button(p,'Edit Weight & intake').waitFor();
  await p.setViewportSize({width:320,height:670});
  await p.emulateMedia({colorScheme:'dark'});
  await snap(p,'narrow');
  await click(p,'Charts');await click(p,'Edit Weight & intake');
  await snap(p,'narrow-editor');
  await click(p,'Remove chart');await save(p,'Delete chart');
  assert.equal(call('report?from='+start+'&to='+day).layout.charts.length,0);
  assert.deepEqual(errors,[]);
  console.log('Passed journal, unit switches, notes, completion, favorite and frequent foods, rate review, ratios, charts, reports, filters, both downloads, touch layouts and concurrent edits.');
} finally {await browser.close();server.close();db.close();}
