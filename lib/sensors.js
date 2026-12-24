import {validDay,shift} from '../public/shared.js';
import {check,current,readings} from './well.js';
import {transaction} from './plans.js';

export const inputs=['weight','fat','steps','active','exercise','sleep','pulse','hrv','pressure','distance','glucose','temperature','oxygen','respiration','heart'];
export const outputs=['nutrition','water','weight','fat','pulse','pressure','glucose','temperature'];
export const defaults={read:[],write:[],source:'',days:7,widgets:false,alerts:false};
const priority=['body','manual','csv','device'];
const kinds={weight:'weight',fat:'bodyFat'};
const indexed={scaleWeight:'weight',fatReading:'bodyFat'};
const allowed=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n&&/^[A-Za-z0-9_.:-]+$/.test(s);
export function options(data){
  const {read,write,source,days,widgets,alerts}=data??{};
  for(const [keys,set] of [[read,inputs],[write,outputs]])check(Array.isArray(keys)&&keys.length===new Set(keys).size&&keys.every(k=>set.includes(k)));
  check([7,30,90,365].includes(days)&&(source===''||allowed(source,160))&&typeof widgets==='boolean'&&typeof alerts==='boolean');
  return {read,write,source,days,widgets,alerts};
}
function validateRecord(kind,r,source,day) {
  check(r&&allowed(r.id,160)&&allowed(r.origin,160)&&!['org.dodiet.mobile','org.dodiet.mobile.sandbox'].includes(r.origin));
  const {id,origin,start,end,offset,value}=r;
  check(!source||origin===source);
  check([start,end,offset].every(Number.isSafeInteger)&&Math.abs(offset)<=1080&&start<=end&&end-start<=48*3600000&&
    Math.abs(end-Date.parse(day))<3*86400000 && new Date(end+offset*60000).toISOString().slice(0,10)===day);
  check(Number.isFinite(value)&&Math.abs(value)<=1e9&&(kind==='temperature'||value>=0));
  if(kind==='weight')check(value>0&&value<=500);
  if(kind==='fat'||kind==='oxygen')check(value<=100);
  if(['active','steps','exercise','sleep','distance'].includes(kind))check(end>start);
  if(['steps','exercise'].includes(kind))check(Number.isInteger(value));
  const row={id,origin,start,end,offset,value};
  if(kind==='pressure'){
    check(Number.isFinite(r.second)&&r.second>0&&r.second<=1e5&&value>0);
    row.second=r.second;
  }
  if(kind==='heart'){
    check(Number.isInteger(r.samples)&&r.samples>0&&r.samples<=1000000);
    row.samples=r.samples;
  }
  if(kind==='sleep'){
    check(value<=48 && Array.isArray(r.stages)&&r.stages.length<=500);
    row.stages=r.stages.map(s=>{
      check(Array.isArray(s)&&s.length===3&&s.every(Number.isSafeInteger)&&s[0]>=start&&s[1]<=end&&s[1]>s[0]&&s[2]>=0&&s[2]<=99);
      return s;
    });
  }
  return row;
}
export function replaceDays(db,device,{kind,days,today}) {
  const settings=device.settings;
  check(settings.read.includes(kind)&&validDay(today)&&Math.abs(Date.now()-Date.parse(today))<48*3600000);
  check(Array.isArray(days)&&days.length>0&&days.length<=31);
  const seen=new Set();
  const put=db.prepare('INSERT OR REPLACE INTO sensor_days VALUES(:account,?,?,?,?)');
  let count=0;
  for(const packet of days){
    const {day,records,total}=packet??{};
    check(validDay(day)&&day<=today&&day>=shift(today,1-settings.days)&&!seen.has(day));
    seen.add(day);check(Array.isArray(records)&&records.length<=2000);
    if(!records.length){
      db.prepare('DELETE FROM sensor_days WHERE account=:account AND kind=? AND day=? AND device=?').run(kind,day,device.id);
      continue;
    }
    const rows=records.map(r=>validateRecord(kind,r,settings.source,day)).sort((a,b)=>a.start-b.start||a.end-b.end);
    check(new Set(rows.map(r=>r.id)).size===rows.length);
    const packed={rows};
    if(['steps','sleep','active','distance'].includes(kind)){
      check(Number.isFinite(total)&&total>=0&&total<=1e9&&(kind!=='sleep'||total<=48));
      packed.total=total;
    }
    put.run(kind,day,device.id,JSON.stringify(packed));
    count+=rows.length;
  }
  return {count};
}

const parse=r=>r?{...JSON.parse(r.settings),revision:r.revision}:{revision:0};
function rule(db,d){return parse(db.prepare('SELECT settings,revision FROM measurement_rules WHERE account=:account AND day=?').get(d));}
const combine=(map,day)=>{if(!map.has(day))map.set(day,{choices:{weight:[],bodyFat:[]},sensors:{}});return map.get(day);};
export function measurements(db,from,to){
  const order=rule(db,'priority').order??priority;
  const map=new Map();
  for(const r of db.prepare('SELECT day,details FROM journal WHERE account=:account AND day BETWEEN ? AND ?').all(from,to)){
    const details=JSON.parse(r.details);
    for(const k of ['weight','bodyFat'])if(details[k]!=null)combine(map,r.day).choices[k].push({key:'body',source:'body',value:details[k]});
  }
  for(const r of readings(db,from,to)){
    if(!Object.hasOwn(indexed,r.metric))continue;
    const k=indexed[r.metric];
    combine(map,r.day).choices[k].push({key:'log:'+r.id,source:r.extra.imported?'csv':'manual',time:r.time,value:r.value});
  }
  for(const d of db.prepare('SELECT day,kind,records,device FROM sensor_days WHERE account=:account AND day BETWEEN ? AND ?').all(from,to)){
    const m=combine(map,d.day),pack=JSON.parse(d.records);
    m.sensors[d.kind]={...pack,device:d.device};
    const k=kinds[d.kind];
    if(k)for(const r of pack.rows)m.choices[k].push({key:d.device+':'+r.id,source:'device',time:new Date(r.end+r.offset*60000).toISOString().slice(11,16),value:r.value,origin:r.origin});
  }
  for(const row of db.prepare('SELECT day,settings,revision FROM measurement_rules WHERE account=:account AND day BETWEEN ? AND ?').all(from,to))combine(map,row.day).rule=parse(row);
  for(const m of map.values()){
    m.values={};m.selected={};
    for(const [k,choices] of Object.entries(m.choices)){
      const manual=m.rule?.[k];
      const chosen=choices.find(v=>v.key===manual)??order.map(source=>choices.findLast(v=>v.source===source)).find(Boolean);
      if(chosen){m.values[k]=chosen.value;m.selected[k]=chosen;}
    }
  }
  return map;
}
export function lastWeight(db,day,from='1900-01-01'){
  const recent=db.prepare(`SELECT max(day) AS day FROM (
    SELECT day FROM journal WHERE account=:account AND day BETWEEN ? AND ? AND json_extract(details,'$.weight') IS NOT NULL
    UNION ALL SELECT day FROM observations WHERE account=:account AND day BETWEEN ? AND ? AND metric='scaleWeight'
    UNION ALL SELECT day FROM sensor_days WHERE account=:account AND day BETWEEN ? AND ? AND kind='weight')`)
    .get(from,day,from,day,from,day)?.day;
  if(recent)return {day:recent,kg:measurements(db,recent,recent).get(recent).values.weight};
}
export function measureAPI(db,method,params,data){
  const day=method==='GET'?params.get('day'):data.day;
  check(validDay(day));
  const prior=rule(db,'priority');
  const map=measurements(db,shift(day,-29)<'1900-01-01'?'1900-01-01':shift(day,-29),day);
  const now=combine(map,day),local=now.rule??{revision:0};
  if(method==='GET')return {...now,rule:local,order:prior.order??priority,version:prior.revision,
    history:[...map].filter(([,v])=>v.selected?.weight||v.selected?.bodyFat).map(([date,v])=>({day:date,...v.selected})).sort((a,b)=>b.day.localeCompare(a.day))};
  check(method==='PUT');
  const {order,weight,bodyFat}=data;
  current(data.version===prior.revision&&data.revision===local.revision);
  check(Array.isArray(order)&&order.length===priority.length&&priority.every(s=>order.includes(s)));
  for(const [k,key] of Object.entries({weight,bodyFat}))current(key===''||now.choices[k].some(v=>v.key===key));
  return transaction(db,()=>{
    const put=db.prepare('INSERT OR REPLACE INTO measurement_rules VALUES(:account,?,?,?)');
    if(!prior.order||prior.order.join()!==order.join())put.run('priority',JSON.stringify({order}),prior.revision+1);
    put.run(day,JSON.stringify({weight,bodyFat}),local.revision+1);
    return {saved:true};
  });
}
// Several sources can describe one workout. Use covered minutes instead of
// adding overlapping workout intervals. Never use this to estimate calories.
function workoutMinutes(rows){
  let end=-Infinity,ms=0;
  for(const r of rows){
    ms+=Math.max(0,r.end-Math.max(end,r.start));
    end=Math.max(end,r.end);
  }
  return ms/60000;
}
export function sensorMetrics(s){
  const more={};
  for(const [k,v] of Object.entries(s)){
    const {rows,total}=v;
    const avg=rows.reduce((sum,r)=>sum+r.value*(r.samples??1),0)/rows.reduce((sum,r)=>sum+(r.samples??1),0);
    more['hc_'+k]=k==='exercise'?workoutMinutes(rows):total??avg;
    if(k==='pressure')more.hc_diastolic=rows.reduce((n,r)=>n+r.second,0)/rows.length;
  }
  return more;
}
export function activeOn(packet,day) {
  if(!packet||new Set(packet.rows.map(r=>r.origin)).size>1)return null;
  let ms=0,end=-Infinity;
  for(const r of packet.rows){
    const start=Date.parse(day)-r.offset*60000;
    ms+=Math.max(0,r.end-Math.max(r.start,start,end));
    end=Math.max(end,r.end);
  }
  return ms?{kcal:packet.total,coverage:Math.min(1,ms/86400000)}:null;
}
