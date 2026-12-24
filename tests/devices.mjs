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

import {seedPhone} from './phone.js';
call('profile',{units:'metric',height:174,weight:70,age:35,sex:'male',activity:1,revision:0});
call('journal',{day,details:{water:420,weight:70,bodyFat:20},revision:0});
call('entries',{day,meal:'Breakfast',foodId:'173944',amount:120,unit:0},'POST');
seedPhone(db,day);
try {
  for(const [width,height,theme] of [[360,800,'light'],[1280,940,'dark']]){
    const p=await device(width,height,theme);
    p.setDefaultTimeout(12000);
    await p.locator('[data-sources]').click();
    await p.locator('[data-order]').waitFor();
    assert.match(await p.locator('.readings').innerText(),/Health Connect/);
    assert.equal(await field(p,'weight').locator('option').count(),3);
    await snap(p,'sources-'+width);
    await field(p,'weight').selectOption('body');
    await p.locator('[data-move]').first().click();
    await click(p,'Save source choices');
    await p.locator('dialog').waitFor({state:'hidden'});
    assert.equal(call('diary?day='+day).resolved.weight,70);
    await p.locator('[data-energy]').click();
    await p.locator('dialog [data-policy]').click();
    await field(p,'source').selectOption('profile');
    await field(p,'mode').selectOption('tracker');
    await field(p,'percent').selectOption('50');
    await click(p,'Save energy settings');
    await p.locator('dialog [data-policy]').waitFor();
    assert.match(await p.locator('dialog').innerText(),/Tracker covers/);
    await snap(p,'energy-'+width);
    await close(p);
    await p.locator('.user').click();
    await click(p,'Connected devices');
    await p.locator('dialog [data-revoke]').first().waitFor();
    await snap(p,'devices-'+width);
    await click(p,'Generate pairing code');
    await p.locator('dialog [data-code-box] strong').waitFor();
    assert.equal((await p.locator('dialog [data-code-box] strong').innerText()).length,12);
    await close(p);
    for(const k of ['water','weight','food','barcode','fast','reminders','devices']){
      await p.evaluate(k=>location.hash='quick-'+k,k);
      await p.locator('dialog[open]').waitFor();
      await close(p);
    }
    await p.close();
  }
  assert.deepEqual(errors,[]);
  console.log('Passed 360 and 1280 px, sources, selected reading, energy settings, device management, widget shortcuts and themes.');
} finally {await browser.close();server.close();db.close();}
