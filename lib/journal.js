import {Problem} from './db.js';
import {lookup} from './catalog.js';
import {sum,shift,validDay} from '../public/shared.js';
import {health,metrics,panels,defaults,daysBetween,nutrition,reading,incomplete,targetFor} from '../public/metrics.js';

function check(condition,message='Check the date and values.') {
  if(!condition) throw new Problem(400,message);
}
function conflict(ok) {
  if(!ok) throw new Problem(409,'Changed on another device. Refresh before trying again.');
}
export function readRange(db,from,to) {
  const rows=db.prepare(`SELECT id,day,meal,snapshot,amount,unit,revision,time FROM entries
    LEFT JOIN entry_times ON entry=id WHERE day BETWEEN ? AND ? ORDER BY id`).all(from,to);
  return rows.map(({snapshot,...row})=>({...row,food:JSON.parse(snapshot)}));
}
export function targetAt(db,day) {
  const row=db.prepare('SELECT settings FROM target_log WHERE day<=? ORDER BY day DESC LIMIT 1').get(day);
  if(row) return JSON.parse(row.settings);
  const {ratios,...data}=db.prepare('SELECT kcal,protein,carbs,fat,micros,ratios FROM targets').get();
  return {...data,micros:JSON.parse(data.micros),...(ratios?{ratios:JSON.parse(ratios)}:{})};
}
export function targetRevision(db) {
  return db.prepare('SELECT coalesce(max(revision),0) AS n FROM target_log').get().n;
}
export function history(db,day) {
  check(validDay(day));
  const latest=db.prepare(`SELECT day,json_extract(details,'$.weight') AS kg FROM journal
    WHERE day<=? AND json_extract(details,'$.weight') IS NOT NULL ORDER BY day DESC LIMIT 1`).get(day);
  return {targets:targetAt(db,day),revision:targetRevision(db),latest,
    dates:db.prepare(`SELECT day,json_extract(settings,'$.kcal') AS kcal FROM target_log ORDER BY day DESC`).all()};
}
export function journal(db,day) {
  const row=db.prepare('SELECT * FROM journal WHERE day=?').get(day);
  return {revision:row?.revision??0,details:row?JSON.parse(row.details):{}};
}
export function imperial(db) {
  return JSON.parse(db.prepare('SELECT settings FROM profile').get().settings)?.units==='imperial';
}
function dashboard(db) {
  const row=db.prepare('SELECT settings,revision FROM dashboard').get();
  return {...defaults,...JSON.parse(row.settings),revision:row.revision};
}
function saveDashboard(db,{revision,panels:list,charts,completeOnly}) {
  check(Array.isArray(list) && new Set(list).size===list.length && list.every(k=>typeof k==='string'&&Object.hasOwn(panels,k)));
  check(Array.isArray(charts) && charts.length<=24 && typeof completeOnly==='boolean','Save up to 24 charts.');
  const cleaned=charts.map(c=>{
    check(c && typeof c.name==='string' && c.name.trim() && c.name.length<=60 && !/[\x00-\x1f]/.test(c.name));
    const {keys,window,pin,style}=c;
    check(Array.isArray(keys) && [1,2].includes(keys.length) && new Set(keys).size===keys.length &&
      keys.every(k=>typeof k==='string' && Object.hasOwn(metrics,k)) && [1,7,14,30].includes(window) &&
      typeof pin==='boolean' && ['line','bar'].includes(style),'Select one or two different metrics.');
    return {name:c.name.trim(),keys,window,pin,style};
  });
  conflict(Number.isSafeInteger(revision) && db.prepare('UPDATE dashboard SET settings=?,revision=revision+1 WHERE revision=?')
    .run(JSON.stringify({panels:list,charts:cleaned,completeOnly}),revision).changes);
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
  db.prepare('INSERT OR REPLACE INTO journal VALUES(?,?,?)').run(day,JSON.stringify(record),revision+1);
  return journal(db,day);
}
export function report(db,from,to,includeEntries=false) {
  check(validDay(from) && validDay(to) && from<=to && daysBetween(from,to)<3660,'Choose an ordered range of up to 3,660 days.');
  const items=Map.groupBy(readRange(db,from,to),r=>r.day);
  const notes=new Map(db.prepare('SELECT * FROM journal WHERE day BETWEEN ? AND ?').all(from,to).map(r=>[r.day,JSON.parse(r.details)]));
  const changes=new Map(db.prepare('SELECT * FROM target_log WHERE day BETWEEN ? AND ?').all(from,to).map(r=>[r.day,JSON.parse(r.settings)]));
  let targets=targetAt(db,from);
  const days=[];
  for(let day=from;day<=to;day=shift(day,1)) {
    const entries=items.get(day)||[], details=notes.get(day)||{};
    targets=changes.get(day)??targets;
    const totals=sum(entries);
    if(!entries.length) for(const k of ['kcal','fat','carbs','protein']) totals[k]=null;
    days.push({day,count:entries.length,...totals,targets,details:{...details,complete:!!details.complete},
      ...(includeEntries?{entries}:{})});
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
  const from=params.get('from'),to=params.get('to'),type=params.get('format');
  check(['csv','json'].includes(type));
  const days=report(db,from,to,true);
  const name='DoDiet-'+from+'-'+to+'.'+type;
  const unit=k=>k+'_'+metrics[k][1];
  if(type==='json') return {name,mime:'application/json',content:JSON.stringify({from,to,
    units:Object.fromEntries(Object.entries(metrics).map(([k,v])=>[k,v[1]])),days})};
  const header=['day','complete','note','entries',...Object.keys(health).map(unit),
    ...nutrition.flatMap(k=>[unit(k),k+'_coverage',unit(k)+'_target']),'meals_and_times'];
  const rows=days.map(d=>[d.day,d.details.complete,d.details.note,d.count,...Object.keys(health).map(k=>reading(d,k)),
    ...nutrition.flatMap(k=>[reading(d,k),reading(d,k)==null?'unknown':incomplete(d,k)?'partial':'known',targetFor(d,k)]),
    d.entries.map(e=>[e.meal,e.time,e.food.name,e.amount,e.food.units[e.unit][0]].filter(x=>x!=null).join(' ')).join(' | ')]);
  return {name,mime:'text/csv',content:'\ufeff'+[header,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n'};
}
export function track(db,method,path,params,data) {
  if(path==='/api/history' && method==='GET') return history(db,params.get('day'));
  if(path==='/api/journal' && method==='PUT') return saveDay(db,data);
  if(path==='/api/dashboard' && method==='PUT') return saveDashboard(db,data);
  if(path==='/api/report' && method==='GET') {
    const from=params.get('from'),to=params.get('to');
    const days=report(db,from,to);
    const active=days.at(-1).targets.plan;
    const latest=active && db.prepare(`SELECT day,json_extract(details,'$.weight') AS kg FROM journal
      WHERE day BETWEEN ? AND ? AND json_extract(details,'$.weight') IS NOT NULL ORDER BY day DESC LIMIT 1`).get(active.start,to);
    return {days,layout:dashboard(db),imperial:imperial(db),latest};
  }
  if(path==='/api/favorites' && method==='PUT') {
    const {id,favorite}=data;
    check(typeof favorite==='boolean' && lookup(db,id)?.id===id && typeof id==='string');
    conflict(db.prepare(favorite?'INSERT OR IGNORE INTO favorites VALUES(?)':'DELETE FROM favorites WHERE foodId=?').run(id).changes);
    return {favorite};
  }
  throw new Problem(405,'Invalid operation.');
}
