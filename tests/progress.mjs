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
  const bad=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open],dialog[open] form,.energy-view,.energy-strip,.energy-link,.insight,.report-tools,.food-tabs,.day-tools,.readout')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.tagName,e.className,e.scrollWidth,e.clientWidth]));
  assert.deepEqual(bad,[],id+' overflows '+JSON.stringify(bad));
  if(output) await p.screenshot({path:output+'/'+id+'.png',animations:'disabled'});
}
async function device(width,height,colorScheme='light'){
  const p=await browser.newPage({viewport:{width,height},isMobile:width<=450,hasTouch:width<=450,timezoneId:'Asia/Shanghai',colorScheme});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(!r.url().startsWith(url+'/')&&!r.url().startsWith('data:image/'))errors.push('Unexpected origin');});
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
const targets={day:shift(day,-40),kcal:2100,protein:95,carbs:240,fat:68,micros:{fiber:32,iron:19,potassium:3400,calcium:1100,c:120,zinc:14,b6:2.5,magnesium:480},maxima:{sodium:2000}};
call('targets',targets);
call('profile',{units:'metric',height:165,weight:65,age:32,sex:'female',activity:1,revision:0});
for(let i=0;i<28;i++){
  const d=shift(day,-i);
  const add=(meal,time,list)=>post('batch',{day:d,action:'add',items:list.map(([foodId,amount])=>({foodId,unit:0,amount})),meal,time});
  add('Breakfast','08:20',[['173904',70],['171711',150+i*4],['170894',160]]);
  add('Lunch','13:30',[['169757',150],['171477',140],['169967',90+i*3]]);
  add('Dinner','18:45',[['172475',190],['170379',230],['169757',180],['171410',15+i%4]]);
  call('journal',{revision:0,day:d,details:{weight:65+.1*(i%5),complete:i!==0}});
  if(i)post('observations',{day:d,time:'06:45',metric:'sleep',quality:3+i%3,bedDate:shift(d,-1),bedTime:'2'+(2+i%2)+':'+(10+i%3*15)});
  post('observations',{day:d,time:'08:00',metric:'mood',value:2+i%4});
}
const closed=p=>p.locator('dialog').waitFor({state:'hidden'});
const seen=(p,s)=>p.locator(s).first().waitFor();
const account=async(p,name)=>{await click(p,'Account');await click(p,name);};
let p;
try {
  p=await device(390,844);
  await click(p,'Health log');await click(p,'Add reading');
  await field(p,'quality').selectOption('4');await click(p,'Save reading');
  await seen(p,'.today-list [data-obs]');await snap(p,'health');
  await click(p,'+ My metric');await fill(p,'name','Stretching');await fill(p,'unit','min');await click(p,'Create metric');
  await fill(p,'value',20);await click(p,'Save reading');await seen(p,'.today-list [data-obs]');
  await p.locator('.today-list [data-obs]').filter({hasText:'Stretching'}).click();await fill(p,'value',25);await click(p,'Save reading');
  await p.locator('.reading-history').filter({hasText:'25'}).waitFor();
  await close(p);
  await click(p,'Progress photos');
  const fixture=Buffer.from(await p.evaluate(()=>{
    const c=document.createElement('canvas');c.width=160;c.height=240;
    const g=c.getContext('2d');g.fillStyle='#00826a';g.fillRect(0,0,160,240);
    g.fillStyle='#c2ead9';g.fillRect(25,25,110,190);
    return c.toDataURL().split(',')[1];
  }),'base64');
  for(const view of ['front','side']){
    await p.locator('[data-upload]').click();
    await field(p,'view').selectOption(view);
    await dialog(p,'input[type=file]').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:fixture});
    await seen(p,'canvas');await field(p,'crop').fill('25');assert.equal(await p.locator('canvas').getAttribute('height'),'180');
    await click(p,'Save photo');await seen(p,'[data-photo]');
  }
  await p.locator('[data-photo]').first().click();await p.locator('[data-photo]').last().click();
  await click(p,'Compare photos');await p.waitForFunction(()=>[...document.querySelectorAll('.photo-pair img')].filter(e=>e.naturalHeight===180).length===2);
  await snap(p,'comparison');await p.locator('[data-remove]').first().click();await click(p,'Delete photo');await closed(p);
  assert.equal(call('progress').length,1);
  await click(p,'Nutrition insights');await seen(p,'.patterns .n-row');await snap(p,'nutrition');
  await click(p,'Edit ratios');await click(p,'+ Add');await click(p,'Save choices');await seen(p,'[data-ratio="4"]');
  await click(p,'Priorities');await click(p,'+ Add');await click(p,'Save choices');
  await click(p,'Food density');await seen(p,'[data-ranked]');await snap(p,'density');
  await field(p,'basis').selectOption('mass');await fill(p,'q','broccoli');await click(p,'Rank foods');
  await p.locator('[data-ranked]').first().filter({hasText:/broccoli/i}).waitFor();await close(p);
  await tab(p,'Targets');await click(p,'Reference targets');await field(p,'stage').selectOption('pregnancy');
  await p.locator('.reference-list input[value=iron]').check();await click(p,'Apply selected to preview');await closed(p);
  assert.equal(await field(p,'micro-iron').inputValue(),'27');
  assert.equal(call('diary?day='+day).targets.micros.iron,19);
  await tab(p,'Trends');await click(p,'Customize');await click(p,'Health');await p.locator('[name=wide][value=wellbeing]').check();
  await click(p,'Save dashboard');await seen(p,'.wide-card');
  await p.locator('.wide-card [data-note]').first().click();await fill(p,'caption','Schedule changed');await click(p,'Save note');await seen(p,'path.annotation');
  await click(p,'Compare & explore');await seen(p,'.heatmap');await snap(p,'analysis');
  await p.locator('.v-scatter').scrollIntoViewIfNeeded();await snap(p,'scatter');
  await field(p,'range').selectOption('30');await p.getByText('28 paired days').waitFor();
  await field(p,'y').selectOption('bio_sleep');await seen(p,'.heatmap');await p.locator('.heatmap').scrollIntoViewIfNeeded();await snap(p,'calendar');await p.locator('.heatmap button').last().click();await closed(p);
  await account(p,'Reminders');await field(p,'kind').selectOption('measure');await field(p,'metric').selectOption('user1');
  await click(p,'+ Add reminder');await snap(p,'reminders');await click(p,'Save reminders');await closed(p);
  assert.equal(call('wellness').alerts[0].metric,'user1');
  await account(p,'Backup status');await seen(p,'.recovery .v-box');await close(p);
  await account(p,'Import CSV');
  const text='Day,Time,Group,Food Name,Amount,Energy (kcal),Protein (g),Carbs (g),Fat (g)\r\n'+shift(day,-35)+',10:05,Breakfast,"Oats, plain",1 cup,100,6,18,1';
  await dialog(p,'input[type=file]').setInputFiles({name:'servings.csv',mimeType:'text/csv',buffer:Buffer.from(text)});
  await click(p,'Preview file');await p.locator('[data-all]').check();await snap(p,'import');
  await click(p,'Import selected');await closed(p);assert.equal(call('diary?day='+shift(day,-35)).entries.length,1);
  await account(p,'Offline diary');await p.locator('summary').click();
  const secret=randomBytes(20).toString('hex');
  await fill(p,'secret',secret);await fill(p,'confirm',secret);await click(p,'Create offline diary');
  await seen(p,'[data-sync]');
  const before=call('diary?day='+day).entries.length;
  await p.context().setOffline(true);
  await click(p,'Queue entry');await click(p,'Edit');await fill(p,'amount',2);await click(p,'Save changes');
  await seen(p,'[data-edit]');
  await p.goto(url+'/');await fill(p,'secret',secret);await click(p,'Unlock offline diary');
  await seen(p,'[data-edit]');await snap(p,'offline');
  assert.equal(call('diary?day='+day).entries.length,before);
  await p.context().setOffline(false);await p.getByText('All entries synced.').waitFor();
  await p.goto(url+'/offline.html');await fill(p,'secret',secret);await click(p,'Unlock offline diary');
  await p.locator('[data-sync]').click();await p.getByText('All entries synced.').waitFor();
  assert.equal(call('diary?day='+day).entries.length,before+1);
  await p.goto(url+'/');await click(p,'Health log');await click(p,'Chart');await seen(p,'.explorer');
  await snap(p,'history');
  p=await device(1440,980);
  await tab(p,'Trends');await snap(p,'dashboard');
  await click(p,'Print / PDF');await field(p,'history').check();await field(p,'metric').selectOption('bio_sleep');
  await p.evaluate(()=>{window.print=()=>{};});
  await click(p,'Print or save PDF');await p.emulateMedia({media:'print'});
  await seen(p,'#print-stage');assert.equal(await p.locator('#app').isVisible(),false);
  assert.doesNotMatch(await p.locator('#print-stage').innerText(),/Schedule changed|Oats, plain/);
  assert.ok((await p.pdf()).length>3000);await snap(p,'print');await p.emulateMedia({media:'screen'});
  p=await device(320,720,'dark');await click(p,'Health log');await seen(p,'.reading-history');await snap(p,'narrow');
  await close(p);await tab(p,'Trends');await click(p,'Compare & explore');await seen(p,'.heatmap');await snap(p,'dark');
  assert.deepEqual(errors,[]);
  console.log('Passed phone, narrow dark and desktop health, crop and gallery, nutrition, reference preview, chart notes and comparisons, PDF, reminders, CSV, offline edit, reopen and sync.');
}catch(e){
  console.error('Synthetic browser diagnostics',errors.slice(0,4),await p?.locator('dialog[open] .error,#status,.recovery,.lab,.health-log').first().innerText({timeout:300}).then(s=>s.slice(0,120)).catch(()=>''));
  throw e;
}finally{await browser.close();server.close();db.close();}
