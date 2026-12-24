import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {Problem,databasePath} from './db.js';
import {micro,validDay} from '../public/shared.js';
import {body,daysBetween} from '../public/metrics.js';
import {settingsDefault,allTypes,clockOK,duration,alertNames,extraMetrics,density} from '../public/well.js';
import {validMeal} from './preferences.js';
import {densityPool} from './catalog.js';

export function check(ok,msg='Check the values and dates.') {
  if(!ok)throw new Problem(400,msg);
}
export function current(ok) {
  if(!ok)throw new Problem(409,'Record changed or unavailable. Refresh before trying again.');
}
export const hash=b=>createHash('sha256').update(b).digest('hex');
export const config=db=>{
  const row=db.prepare('SELECT settings,revision FROM wellness WHERE account=:account').get();
  return {...settingsDefault,...JSON.parse(row?.settings??'{}'),revision:row?.revision??0};
};
const safe=(s,n)=>typeof s==='string' && s.length<=n && s.trim() && !/[\x00-\x1f<>]/.test(s);
export const metricKey=k=>typeof k==='string'&&Object.hasOwn(micro,k);
const unique=(list,n)=>Array.isArray(list)&&list.length<=n&&new Set(list).size===list.length;
function saveSettings(db,data) {
  const prior=config(db);
  current(data.revision===prior.revision);
  const {custom,pairs,priorities,quiet,fast,alerts,notifications}={...prior,...data};
  check(Array.isArray(custom)&&custom.length<=80&&custom.length>=prior.custom.length);
  const types=custom.map((d,i)=>{
    check(d&&d.id==='user'+(i+1)&&safe(d.name,48)&&safe(d.unit,16)&&
      ['number','rating','count','toggle'].includes(d.type)&&['daily','weekly','monthly','occasional'].includes(d.frequency));
    if(i<prior.custom.length)check(d.type===prior.custom[i].type&&d.unit===prior.custom[i].unit,'Create a new metric to change type or unit.');
    return {id:d.id,name:d.name.trim(),unit:d.unit.trim(),type:d.type,frequency:d.frequency,category:'My metrics'};
  });
  const defs=allTypes({custom:types});
  check(unique(defs.map(d=>d.name.toLowerCase()),120),'Use distinct metric names.');
  check(Array.isArray(pairs)&&pairs.length<=12&&pairs.every(p=>Array.isArray(p)&&p.length===2&&p[0]!==p[1]&&p.every(metricKey))&&unique(pairs.map(p=>p.join('/')),12),'Pick up to 12 distinct nutrient pairs.');
  const known=extraMetrics({custom:types,pairs});
  const charts=JSON.parse(db.prepare('SELECT settings FROM dashboard WHERE account=:account').get().settings).charts??[];
  check(!charts.some(c=>c.keys.some(k=>k.startsWith('ratio_')&&!known[k])),'Remove charts using this ratio before deleting it.');
  check(unique(priorities,8)&&priorities.every(k=>metricKey(k)&&k!=='sodium'));
  check([quiet,fast].every(p=>Array.isArray(p)&&p.length===2&&p.every(clockOK))&&fast[0]!==fast[1]);
  check(typeof notifications==='boolean'&&Array.isArray(alerts)&&alerts.length<=24);
  const clean=alerts.map(r=>{
    check(r && typeof r.kind==='string'&&Object.hasOwn(alertNames,r.kind)&&clockOK(r.time));
    const rule={kind:r.kind,time:r.time};
    if(r.kind==='meal'){check(validMeal(db,r.meal));rule.meal=r.meal;}
    if(r.kind==='water'){check(Number.isFinite(r.amount)&&r.amount>0&&r.amount<=30000);rule.amount=r.amount;}
    if(r.kind==='measure'){check(defs.some(d=>d.id===r.metric));rule.metric=r.metric;}
    if(r.kind==='review'){check(Number.isInteger(r.weekday)&&r.weekday>=0&&r.weekday<=6);rule.weekday=r.weekday;}
    return rule;
  });
  const settings={custom:types,pairs,priorities,quiet,fast,alerts:clean,notifications};
  db.prepare('INSERT OR REPLACE INTO wellness VALUES(:account,?,?)').run(JSON.stringify(settings),prior.revision+1);
  return config(db);
}
export function readings(db,from,to) {
  return db.prepare('SELECT id,day,time,metric,value,extra,revision FROM observations WHERE account=:account AND day BETWEEN ? AND ? ORDER BY day,time,id')
    .all(from,to).map(r=>({...r,extra:JSON.parse(r.extra)}));
}
export function observation(db,data,id,settings=config(db)) {
  const {day,time,metric}=data;
  const def=allTypes(settings).find(d=>d.id===metric);
  check(def&&validDay(day)&&clockOK(time));
  const extra={};
  if(data.imported===true)extra.imported=true;
  if(id&&db.prepare('SELECT json_extract(extra,\'$.imported\') AS imported FROM observations WHERE account=:account AND id=?').get(id)?.imported)extra.imported=true;
  let value=data.value;
  const rating=n=>Number.isInteger(n)&&n>=1&&n<=5;
  if(def.type==='sleep') {
    value=duration(day,time,data.bedDate,data.bedTime);
    check(value!=null,'Check start and wake times within a day of each other.');
    const start=data.bedDate+'T'+data.bedTime,end=day+'T'+time;
    check(!db.prepare(`SELECT 1 FROM observations WHERE account=:account AND metric='sleep' AND id<>?
      AND day||'T'||time>? AND json_extract(extra,'$.bedDate')||'T'||json_extract(extra,'$.bedTime')<? LIMIT 1`)
      .get(id??0,start,end),'Sleep overlaps an existing interval. Edit the earlier reading first.');
    Object.assign(extra,{bedDate:data.bedDate,bedTime:data.bedTime});
    if(data.quality!=null){check(rating(data.quality));extra.quality=data.quality;}
  }
  check(Number.isFinite(value)&&Math.abs(value)<=1e9);
  if(def.type==='pressure'){
    check(Number.isFinite(data.diastolic)&&data.diastolic>0&&data.diastolic<=1e9&&value>0);
    extra.diastolic=data.diastolic;
  }
  if(def.type==='rating')check(rating(value));
  if(def.type==='toggle')check([0,1].includes(value));
  if(def.type==='count')check(Number.isInteger(value)&&value>=0);
  if(def.category!=='My metrics'&&metric!=='temperature')check(value>=0);
  if(metric==='fatReading')check(value<=100);
  if(data.note){check(safe(data.note,300));extra.note=data.note.trim();}
  const args=[day,time,metric,value,JSON.stringify(extra)];
  if(id) {
    check(Number.isSafeInteger(data.revision));
    current(db.prepare('UPDATE observations SET day=?,time=?,metric=?,value=?,extra=?,revision=revision+1 WHERE account=:account AND id=? AND revision=?')
      .run(...args,id,data.revision).changes);
  } else id=db.prepare('INSERT INTO observations(account,day,time,metric,value,extra) VALUES(:account,?,?,?,?,?)').run(...args).lastInsertRowid;
  return {id};
}
// Only opaque, single-frame lossy VP8 from the canvas encoder. Rebuild a
// minimal RIFF envelope. No auxiliary chunks, source filenames or EXIF.
export function photoBytes(data) {
  check(typeof data==='string'&&data.length<=131072&&/^[A-Za-z0-9+/]+={0,2}$/.test(data));
  const buf=Buffer.from(data,'base64');
  check(buf.length>=30&&buf.length<=98304&&buf.toString('base64')===data &&
    buf.toString('latin1',0,4)==='RIFF'&&buf.readUInt32LE(4)===buf.length-8&&
    buf.toString('latin1',8,16)==='WEBPVP8 '&&!(buf[20]&1)&&buf.readUIntBE(23,3)===0x9d012a,'Use a static WebP photo from the crop tool.');
  const n=buf.readUInt32LE(16);
  check(n>=10 && n+(n%2)+20===buf.length && (buf.readUIntLE(20,3)>>>5)<n);
  for(const pos of [26,28])check(buf.readUInt16LE(pos)>0&&buf.readUInt16LE(pos)<=800);
  if(n%2)buf[buf.length-1]=0;
  return buf;
}
function progress(db,data){
  const {day,view,measurements}=data;
  check(validDay(day)&&['front','side','back'].includes(view)&&measurements&&typeof measurements==='object');
  const values={};
  for(const [k,n] of Object.entries(measurements)) {
    check(Object.hasOwn(body,k)&&Number.isFinite(n)&&n>=body[k][2]&&n<=body[k][3]);values[k]=n;
  }
  const image=photoBytes(data.image);
  check(db.prepare('SELECT coalesce(sum(length(image)),0) n FROM progress WHERE account=:account').get().n+image.length<=8*1024**2,'Your photo gallery is full. Remove older images to continue.');
  // Reserve room within the combined off-site backup transport envelope.
  check(db.prepare('SELECT (page_count-freelist_count)*page_size total FROM pragma_page_count,pragma_freelist_count,pragma_page_size WHERE :account>0').get().total+image.length<36*1024**2,'Storage reserve reached. Review backup capacity with the operator.');
  check(!db.prepare('SELECT 1 FROM progress WHERE account=:account AND day=? AND view=?').get(day,view),'An image for this date and angle already exists.');
  const id=db.prepare('INSERT INTO progress(account,day,view,measurements,image,digest) VALUES(:account,?,?,?,?,?)')
    .run(day,view,JSON.stringify(values),image,hash(image)).lastInsertRowid;
  return {id};
}
function recovery(db) {
  if(db.id!==1)throw new Problem(403,'Owner only.');
  const info={schema:9,verified:null,offsite:null,automatic:false};
  try {
    const status=JSON.parse(readFileSync(join(dirname(databasePath),'recovery-status.json'),'utf8'));
    for(const key of ['verified','offsite'])if(Number.isSafeInteger(status[key])&&status[key]>0&&status[key]<=Date.now()+60000)info[key]=status[key];
    info.automatic=status.automatic===true && Number.isSafeInteger(status.checked)&&Math.abs(Date.now()-status.checked)<36*3600000;
  }catch{}
  return info;
}
export function well(db,method,path,params,data) {
  const get=method==='GET',id=Number(path.split('/')[3]);
  if(get&&path==='/api/recovery')return recovery(db);
  if(get&&path==='/api/density') {
    const key=params.get('key'),basis=params.get('basis'),q=params.get('q')||'';
    check(metricKey(key)&&['mass','serving','energy'].includes(basis)&&q.length<=80);
    return density(densityPool(db,q,params.get('scope')),key,basis);
  }
  if(path==='/api/wellness') {
    if(get)return config(db);
    if(method==='PUT')return saveSettings(db,data);
  }
  if(path==='/api/annotations'&&method==='PUT'){
    const {day,caption,revision}=data;
    check(validDay(day)&&(caption===''||safe(caption,140)));
    const old=db.prepare('SELECT revision FROM annotations WHERE account=:account AND day=?').get(day);
    current(revision===(old?.revision??0));
    db.prepare('INSERT OR REPLACE INTO annotations VALUES(:account,?,?,?)').run(day,caption.trim(),revision+1);
    return {revision:revision+1};
  }
  if(path==='/api/observations'&&get){
    const from=params.get('from'),to=params.get('to');
    check(validDay(from)&&validDay(to)&&from<=to&&daysBetween(from,to)<3660);
    return readings(db,from,to);
  }
  if(path==='/api/observations'&&method==='POST')return observation(db,data);
  if(/^\/api\/observations\/[1-9]\d*$/.test(path)) {
    if(method==='PUT')return observation(db,data,id);
    if(method==='DELETE'){
      check(Number.isSafeInteger(data.revision));
      current(db.prepare('DELETE FROM observations WHERE account=:account AND id=? AND revision=?').run(id,data.revision).changes);
      return {deleted:true};
    }
  }
  if(path==='/api/progress'&&get)return db.prepare('SELECT id,day,view,measurements FROM progress WHERE account=:account ORDER BY day DESC,id DESC').all()
    .map(r=>({...r,measurements:JSON.parse(r.measurements)}));
  if(path==='/api/progress'&&method==='POST')return progress(db,data);
  if(/^\/api\/progress\/[1-9]\d*$/.test(path)) {
    if(get) {
      const row=db.prepare('SELECT image FROM progress WHERE account=:account AND id=?').get(id);
      if(!row)throw new Problem(404,'Image unavailable.');
      return {image:Buffer.from(row.image).toString('base64')};
    }
    if(method==='DELETE'){
      current(db.prepare('DELETE FROM progress WHERE account=:account AND id=?').run(id).changes);
      return {deleted:true};
    }
  }
  throw new Problem(405,'Invalid operation.');
}
