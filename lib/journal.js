import {lastWeight,measurements,activeOn,sensorMetrics} from './sensors.js';
import {Problem,scope} from './db.js';
import {energyAPI,tracking} from './energy.js';
import {energyDay,energyMetrics} from '../public/balance.js';
import {preferences} from './preferences.js';
import {intake} from '../public/nutrition.js';
import {config,readings} from './well.js';
import {extraMetrics,dailyMeasures,nutritionSeries} from '../public/well.js';
import {lookup} from './catalog.js';
import {sum,shift,validDay,splitMacros} from '../public/shared.js';
import {health,metrics,panels,defaults,daysBetween,nutrition,reading,incomplete,targetFor} from '../public/metrics.js';

function check(condition,message='Check the date and values.') {
  if(!condition) throw new Problem(400,message);
}
function conflict(ok) {
  if(!ok) throw new Problem(409,'Changed on another device. Refresh before trying again.');
}
export function readRange(db,from,to) {
  const rows=db.prepare(`SELECT id,day,meal,snapshot,amount,unit,revision,time FROM entries
    LEFT JOIN entry_times ON entry=id AND entry_times.account=:account WHERE entries.account=:account AND day BETWEEN ? AND ? ORDER BY id`).all(from,to);
  return rows.map(({snapshot,...row})=>({...row,food:JSON.parse(snapshot)}));
}
export function baseAt(db,day) {
  const row=db.prepare('SELECT settings FROM target_log WHERE account=:account AND day<=? ORDER BY day DESC LIMIT 1').get(day);
  if(row) return JSON.parse(row.settings);
  const {ratios,...data}=db.prepare('SELECT kcal,protein,carbs,fat,micros,ratios FROM targets WHERE account=:account').get();
  return {...data,micros:JSON.parse(data.micros),...(ratios?{ratios:JSON.parse(ratios)}:{})};
}
export function targetRevision(db) {
  return Math.max(...['target_log','cycles','overrides'].map(table=>
    db.prepare('SELECT coalesce(max(revision),0) AS n FROM '+table+' WHERE account=:account').get().n));
}
const emptyCycle=()=>({week:Array(7).fill('base'),training:null,rest:null});
const emptyDate=()=>({mode:'auto',kcal:null});
function setting(db,day,exact) {
  const statement=exact?'SELECT * FROM overrides WHERE account=:account AND day=?':
    'SELECT * FROM cycles WHERE account=:account AND day<=? ORDER BY day DESC LIMIT 1';
  const row=db.prepare(statement).get(day);
  return row?{...JSON.parse(row.settings),from:row.day}:exact?emptyDate():emptyCycle();
}
function effective(base,day,cycle,special) {
  const mode=special.mode==='auto'?cycle.week[new Date(day+'T12:00Z').getUTCDay()]:special.mode;
  const kcal=mode==='custom'?special.kcal:cycle[mode];
  if(mode==='base'||!kcal) return base;
  const grams=base.ratios && splitMacros(kcal,base.ratios);
  // Extreme legacy ratios may be out of range at a different energy level.
  if(base.ratios&&!grams) return {...base,schedule:'base · incompatible ratio'};
  return {...base,kcal,schedule:mode,...(grams?{protein:grams[0],carbs:grams[1],fat:grams[2]}:{})};
}
export function dayEnergy(db,day,intake=null) {
  const special=setting(db,day,true);
  const target=effective(baseAt(db,day),day,setting(db,day,false),special);
  const {policy,activity,fasts}=tracking(db,day,day)(day);
  const tracked=activeOn(measurements(db,day,day).get(day)?.sensors.active,day);
  return energyDay(day,target,special,policy,activity,fasts,intake,tracked);
}
export function targetAt(db,day) {
  return dayEnergy(db,day).targets;
}
function saveCycle(db,{day,revision,cycle,special}) {
  check(validDay(day));
  conflict(targetRevision(db)===revision);
  const modes=['base','training','rest'];
  const valid=k=>Number.isInteger(k)&&k>=1000&&k<=20000;
  check(cycle && Array.isArray(cycle.week)&&cycle.week.length===7&&cycle.week.every(x=>modes.includes(x)));
  check(special && [...modes,'auto','custom'].includes(special.mode));
  const {week,training,rest}=cycle,{mode,kcal}=special;
  const base=baseAt(db,day);
  for(const key of ['training','rest']) {
    const n=cycle[key];
    check(n===null?!week.includes(key)&&mode!==key:valid(n),'Set a valid energy value for each day type used.');
  }
  check(mode==='custom'?valid(kcal):kcal===null,'Enter a value for this date.');
  for(const n of [training,rest,kcal]) if(n!==null&&base.ratios)
    check(splitMacros(n,base.ratios),'Review your macro split and energy values.');
  const updates=[['cycles',{week,training,rest}],['overrides',{mode,kcal}]];
  for(const [table,next] of updates) {
    const {from,...before}=setting(db,day,table==='overrides');
    if(JSON.stringify(next)===JSON.stringify(before)) continue;
    db.prepare('INSERT OR REPLACE INTO '+table+' VALUES(:account,?,?,?)').run(day,JSON.stringify(next),revision+1);
  }
  return history(db,day);
}
export function history(db,day) {
  check(validDay(day));
  const latest=lastWeight(db,day);
  return {targets:baseAt(db,day),effective:targetAt(db,day),cycle:setting(db,day,false),special:setting(db,day,true),revision:targetRevision(db),latest,
    dates:db.prepare(`SELECT day,json_extract(settings,'$.kcal') AS kcal FROM target_log WHERE account=:account ORDER BY day DESC`).all()};
}
export function journal(db,day) {
  const row=db.prepare('SELECT * FROM journal WHERE account=:account AND day=?').get(day);
  return {revision:row?.revision??0,details:row?JSON.parse(row.details):{}};
}
export function imperial(db) {
  return JSON.parse(db.prepare('SELECT settings FROM profile WHERE account=:account').get().settings)?.units==='imperial';
}
function dashboard(db) {
  const row=db.prepare('SELECT settings,revision FROM dashboard WHERE account=:account').get();
  return {...defaults,...JSON.parse(row.settings),revision:row.revision};
}
function saveDashboard(db,{revision,panels:list,charts,completeOnly,wide=[]}) {
  const valid={...metrics,...extraMetrics(config(db))};
  check(Array.isArray(wide)&&wide.length<=48&&wide.every(k=>Object.hasOwn(panels,k)||/^chart\d{1,2}$/.test(k)));
  check(Array.isArray(list) && new Set(list).size===list.length && list.every(k=>typeof k==='string'&&Object.hasOwn(panels,k)));
  check(Array.isArray(charts) && charts.length<=24 && typeof completeOnly==='boolean','Save up to 24 charts.');
  const cleaned=charts.map(c=>{
    check(c && typeof c.name==='string' && c.name.trim() && c.name.length<=60 && !/[\x00-\x1f]/.test(c.name));
    const {keys,window,pin,style}=c;
    check(Array.isArray(keys) && [1,2].includes(keys.length) && new Set(keys).size===keys.length &&
      keys.every(k=>typeof k==='string' && Object.hasOwn(valid,k)) && [1,7,14,30].includes(window) &&
      typeof pin==='boolean' && ['line','bar'].includes(style),'Select one or two different metrics.');
    return {name:c.name.trim(),keys,window,pin,style};
  });
  const current=JSON.parse(db.prepare('SELECT settings FROM dashboard WHERE account=:account').get().settings);
  conflict(Number.isSafeInteger(revision) && db.prepare('UPDATE dashboard SET settings=?,revision=revision+1 WHERE account=:account AND revision=?')
    .run(JSON.stringify({...current,wide,panels:list,charts:cleaned,completeOnly}),revision).changes);
  return dashboard(db);
}
function saveDay(db,{day,details,revision}) {
  check(validDay(day) && details && typeof details==='object' && !Array.isArray(details));
  const {note='',complete=false}=details;
  check(typeof note==='string' && note.length<=2000 && !note.includes('\0') && typeof complete==='boolean');
  const record={note,complete};
  for(const [k,[name,,min,max]] of Object.entries(health)) {
    const n=details[k];
    if(n==null) continue;
    check(Number.isFinite(n) && n>=min && n<=max,'Check '+name.toLowerCase()+' and its units.');
    record[k]=n;
  }
  conflict(journal(db,day).revision===revision);
  db.prepare('INSERT OR REPLACE INTO journal VALUES(:account,?,?,?)').run(day,JSON.stringify(record),revision+1);
  return journal(db,day);
}
export function report(db,from,to,includeEntries=false,source='all') {
  check(validDay(from) && validDay(to) && from<=to && daysBetween(from,to)<3660,'Choose an ordered range of up to 3,660 days.');
  check(['all','foods','supplements'].includes(source));
  const items=Map.groupBy(readRange(db,from,to),r=>r.day);
  const settings=config(db),personal=preferences(db).scoreKeys;
  const observed=Map.groupBy(readings(db,from,to),r=>r.day);
  const notesOnChart=new Map(db.prepare('SELECT day,caption,revision FROM annotations WHERE account=:account AND day BETWEEN ? AND ?').all(from,to).map(r=>[r.day,r]));
  const tracker=tracking(db,from,to);
  const notes=new Map(db.prepare('SELECT * FROM journal WHERE account=:account AND day BETWEEN ? AND ?').all(shift(from,-6),to).map(r=>[r.day,JSON.parse(r.details)]));
  const measuresByDay=measurements(db,shift(from,-6),to);
  for(const [day,m] of measuresByDay)if(Object.keys(m.values).length)notes.set(day,{...notes.get(day),...m.values});
  const changes=new Map(db.prepare('SELECT * FROM target_log WHERE account=:account AND day BETWEEN ? AND ?').all(from,to).map(r=>[r.day,JSON.parse(r.settings)]));
  const schedule=table=>new Map(db.prepare('SELECT * FROM '+table+' WHERE account=:account AND day BETWEEN ? AND ?')
    .all(from,to).map(r=>[r.day,JSON.parse(r.settings)]));
  const cycles=schedule('cycles'),exceptions=schedule('overrides');
  let base=baseAt(db,from),cycle=setting(db,from,false);
  const days=[];
  for(let day=from;day<=to;day=shift(day,1)) {
    const all=items.get(day)||[],entries=intake(all,source), details=notes.get(day)||{};
    base=changes.get(day)??base;
    cycle=cycles.get(day)??cycle;
    const special=exceptions.get(day)??emptyDate(),target=effective(base,day,cycle,special);
    const {policy,activity,fasts}=tracker(day);
    const totals=sum(entries);
    if(!entries.length) for(const k of ['kcal','fat','carbs','protein']) totals[k]=null;
    const measured=measuresByDay.get(day),sensors=measured?.sensors??{};
    const {targets,energy}=energyDay(day,target,special,policy,activity,fasts,source==='all'?totals.kcal:all.length?sum(all).kcal:null,activeOn(sensors.active,day));
    const recent=details.weight==null?[]:Array.from({length:7},(_,i)=>notes.get(shift(day,-i))).filter(d=>d?.weight!=null);
    const mean=rows=>rows.length<2?null:rows.reduce((s,d)=>s+d.weight,0)/rows.length;
    energy.smoothed=mean(recent);
    energy.completeMean=details.complete?mean(recent.filter(d=>d.complete)):null;
    const measures=observed.get(day)||[];
    const {more,coverage}=nutritionSeries({...totals,count:entries.length,targets},settings,personal);
    Object.assign(more,dailyMeasures(measures,settings),sensorMetrics(sensors));
    const meals={},hours={};
    for(const e of entries) {
      const kcal=e.food.kcal*e.amount*e.food.units[e.unit][1]/e.food.base;
      const hour=e.time?e.time.slice(0,2):'untimed';
      meals[e.meal]=(meals[e.meal]??0)+kcal;
      hours[hour]=(hours[hour]??0)+kcal;
    }
    days.push({day,more,coverage,meals,hours,annotation:notesOnChart.get(day),count:entries.length,hasFood:entries.some(e=>!e.food.supplement && e.food.kcal>0),
      ...totals,targets,energy,details:{...details,complete:!!details.complete},
      ...(includeEntries?{entries,activity,fasts,measures,sensors,selected:measured?.selected,bodyReadings:measured?.choices}:{})});
  }
  return days;
}
function csvCell(value) {
  if(value==null) return '';
  if(typeof value==='number') return String(value);
  // Spreadsheet readers may evaluate a formula even in a quoted cell.
  const text=String(value).replace(/^(?=[\s\uFEFF]*[+=@-]|[\t\r\n])/,"'");
  return '"'+text.replaceAll('"','""')+'"';
}
export function exportDiary(db,params) {
  db=scope(db);
  const from=params.get('from'),to=params.get('to'),type=params.get('format');
  check(['csv','json'].includes(type));
  const days=report(db,from,to,true);
  const prefs=preferences(db),names=new Map(prefs.groups.map(g=>[g.id,g.name]));
  const name='DoDiet-'+from+'-'+to+'.'+type;
  const wellness=config(db),extensions=extraMetrics(wellness);
  const unit=k=>k+'_'+metrics[k][1];
  if(type==='json') return {name,mime:'application/json',content:JSON.stringify({from,to,
    preferences:prefs,wellness,units:Object.fromEntries(Object.entries({...metrics,...extensions}).map(([k,v])=>[k,v[1]])),days})};
  const header=['day','complete','note','entries',...Object.keys(health).map(unit),
    ...nutrition.flatMap(k=>[unit(k),k+'_coverage',unit(k)+'_target',unit(k)+'_maximum']),'meals_and_times',
    ...Object.keys(energyMetrics).map(unit),'baseline_source','baseline_from','credit_percent','activities','fasts_utc','annotation',...Object.entries(extensions).map(([k,v])=>k+'_'+v[1])];
  const rows=days.map(d=>[d.day,d.details.complete,d.details.note,d.count,...Object.keys(health).map(k=>reading(d,k)),
    ...nutrition.flatMap(k=>[reading(d,k),reading(d,k)==null?'unknown':incomplete(d,k)?'partial':'known',targetFor(d,k),d.targets.maxima?.[k]]),
    d.entries.map(e=>[names.get(e.meal)??e.meal,e.time,e.food.name,e.amount,e.food.units[e.unit][0]].filter(x=>x!=null).join(' ')).join(' | '),
    ...Object.keys(energyMetrics).map(k=>reading(d,k)),d.energy.source,d.energy.from,d.energy.percent,
    d.activity.map(a=>a.name+' '+a.kcal+' kcal '+(a.extra?'extra':'included')).join(' | '),
    d.fasts.map(f=>new Date(f.start).toISOString()+' / '+new Date(f.end).toISOString()).join(' | '),d.annotation?.caption,...Object.keys(extensions).map(k=>d.more[k])]);
  return {name,mime:'text/csv',content:'\ufeff'+[header,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n'};
}
export function track(db,method,path,params,data) {
  if(/^\/api\/(activity|fasts|energy|adaptive)(\/|$)/.test(path)) return energyAPI(db,method,path,params,data,{history,report,imperial});
  if(path==='/api/cycle' && method==='PUT') return saveCycle(db,data);
  if(path==='/api/history' && method==='GET') return history(db,params.get('day'));
  if(path==='/api/journal' && method==='PUT') return saveDay(db,data);
  if(path==='/api/dashboard' && method==='PUT') return saveDashboard(db,data);
  if(path==='/api/report' && method==='GET') {
    const from=params.get('from'),to=params.get('to');
    const days=report(db,from,to,false,params.get('source')??'all');
    const active=days.at(-1).targets.plan;
    const latest=active && lastWeight(db,to,active.start);
    return {days,layout:dashboard(db),wellness:config(db),imperial:imperial(db),latest};
  }
  if(path==='/api/favorites' && method==='PUT') {
    const {id,favorite}=data;
    check(typeof favorite==='boolean' && lookup(db,id)?.id===id && typeof id==='string');
    conflict(db.prepare(favorite?'INSERT OR IGNORE INTO favorites VALUES(:account,?)':'DELETE FROM favorites WHERE account=:account AND foodId=?').run(id).changes);
    return {favorite};
  }
  throw new Problem(405,'Invalid operation.');
}
