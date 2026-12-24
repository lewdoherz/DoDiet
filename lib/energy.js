import {createHash} from 'node:crypto';
import {Problem} from './db.js';
import {transaction} from './plans.js';
import {validDay,shift} from '../public/shared.js';
import {adaptiveEstimate,profileEnergy,rescale} from '../public/balance.js';

function check(ok,message='Check the date and values.') {
  if(!ok) throw new Problem(400,message);
}
function current(ok) {
  if(!ok) throw new Problem(409,'Records changed. Close and reopen to refresh before saving.');
}
function revision(db) {
  return db.prepare('SELECT revision FROM tracking_state WHERE account=:account').get()?.revision??0;
}
function profile(db) {
  const {revision,settings}=db.prepare('SELECT revision,settings FROM profile WHERE account=:account').get();
  const saved=JSON.parse(settings);
  return {profileRevision:revision,saved,snapshot:profileEnergy(saved)};
}
function readPolicy(db,day) {
  const row=db.prepare('SELECT settings FROM energy_log WHERE account=:account AND day<=? ORDER BY day DESC LIMIT 1').get(day);
  return row?JSON.parse(row.settings):{percent:0};
}
export function tracking(db,from,to) {
  const changes=new Map(db.prepare('SELECT * FROM energy_log WHERE account=:account AND day BETWEEN ? AND ?')
    .all(from,to).map(r=>[r.day,JSON.parse(r.settings)]));
  let policy=readPolicy(db,from);
  const activities=Map.groupBy(db.prepare('SELECT id,name,day,kcal,extra FROM activity_log WHERE account=:account AND day BETWEEN ? AND ? ORDER BY id')
    .all(from,to).map(a=>({...a,extra:!!a.extra})),r=>r.day);
  const fasts=Map.groupBy(db.prepare('SELECT id,start,end,offset,day FROM fasts WHERE account=:account AND day BETWEEN ? AND ? ORDER BY start')
    .all(from,to),r=>r.day);
  return day=>{
    policy=changes.get(day)??policy;
    return {policy,activity:activities.get(day)??[],fasts:fasts.get(day)??[]};
  };
}

function saveActivity(db,method,id,{day,name,kcal,extra}) {
  if(method==='DELETE') {
    current(db.prepare('DELETE FROM activity_log WHERE account=:account AND id=?').run(id).changes);
    return;
  }
  check(validDay(day) && typeof name==='string' && name.trim() && name.length<=80 && !/[\x00-\x1f]/.test(name));
  check(Number.isInteger(kcal)&&kcal>=1&&kcal<=20000&&typeof extra==='boolean','Enter whole kcal from 1 to 20,000.');
  const args=[day,name.trim(),kcal,Number(extra)];
  if(id) current(db.prepare('UPDATE activity_log SET day=?,name=?,kcal=?,extra=? WHERE account=:account AND id=?').run(...args,id).changes);
  else db.prepare('INSERT INTO activity_log(account,day,name,kcal,extra) VALUES(:account,?,?,?,?)').run(...args);
}
const validInstant=(t,now)=>Number.isSafeInteger(t)&&t>=Date.UTC(1900,0,1)&&t<=now;
function saveFast(db,method,id,{action,start,end,offset}) {
  const now=Date.now();
  const old=id && db.prepare('SELECT start,end,offset,day FROM fasts WHERE account=:account AND id=?').get(id);
  if(id) current(old);
  if(method==='DELETE') {
    db.prepare('DELETE FROM fasts WHERE account=:account AND id=?').run(id);
    return;
  }
  if(action==='start'&&!id) {start=now;end=null;}
  else if(action==='stop'&&id) {current(old.end===null);start=old.start;end=now;}
  else {
    check(action==='edit' && (end!==null || (id&&old.end===null)));
    if(old && old.end===end) offset=old.offset;
  }
  check(Number.isInteger(offset)&&offset>=-840&&offset<=840,'Check your device time zone.');
  check(validInstant(start,now) && (end===null || (validInstant(end,now)&&end>start)),
    'Choose times in the past, with the end after the start.');
  const day=end===null?null:new Date(end+offset*60000).toISOString().slice(0,10);
  check(!day || validDay(day));
  check(!db.prepare(`SELECT 1 FROM fasts WHERE account=:account AND id<>?
    AND (end IS NULL OR end>?) AND start<? LIMIT 1`).get(id,start,end??Number.MAX_SAFE_INTEGER),
    'This overlaps another fast. Check the history or stop the running timer.');
  if(id) db.prepare('UPDATE fasts SET start=?,end=?,offset=?,day=? WHERE account=:account AND id=?').run(start,end,offset,day,id);
  else db.prepare('INSERT INTO fasts(account,start,end,offset,day) VALUES(:account,?,?,?,?)').run(start,end,offset,day);
}
function savePolicy(db,{day,percent,source,profileRevision,mode}) {
  check(validDay(day)&&[0,25,50,75,100].includes(percent)&&['profile','keep','off'].includes(source));
  let next=readPolicy(db,day);
  mode??=next.mode??'fixed';check(['fixed','tracker'].includes(mode));
  if(source==='profile') {
    const p=profile(db);
    current(p.profileRevision===profileRevision);
    check(p.snapshot,'Save a profile in Targets first.');
    next={from:day,snapshot:p.snapshot};
  } else if(source==='off') next={from:day,snapshot:null};
  db.prepare('INSERT OR REPLACE INTO energy_log VALUES(:account,?,?)').run(day,JSON.stringify({...next,percent,mode}));
}
function review(db,day,{history,report}) {
  const from=shift(day,-28),to=shift(day,-1);
  const previous=validDay(from)?report(db,from,to):[];
  const {saved,snapshot,profileRevision}=profile(db);
  const h=history(db,day);
  const estimate=adaptiveEstimate(previous,saved);
  const next=h.dates.filter(r=>r.day>day).at(-1)?.day??null;
  if(!estimate.error) {
    if(day>new Date(Date.now()+14*3600000).toISOString().slice(0,10))
      estimate.error='Choose today or a past date to review the preceding four weeks.';
    else if(h.special.mode!=='auto'||h.effective.schedule)
      estimate.error='This date has a fixed schedule or override. Review on a base day.';
    else if(!rescale(h.targets,estimate.kcal)) estimate.error='Review the macro split before applying.';
  }
  const stamp=createHash('sha256').update(JSON.stringify([day,previous.map(d=>[d.kcal,d.count,d.hasFood,d.details.complete,d.details.weight]),
    profileRevision,h.revision,revision(db)])).digest('hex');
  return {estimate,stamp,base:h.targets,next,profileRevision,snapshot,targetRevision:h.revision};
}
function apply(db,data,tools) {
  const {day,eligible,reviewed}=data;
  check(validDay(day)&&eligible===true&&reviewed===true,'Review both confirmations before applying.');
  const {estimate,stamp,base,targetRevision,snapshot}=review(db,day,tools);
  current(stamp===data.stamp && estimate.kcal===data.kcal);
  check(!estimate.error,estimate.error);
  const {plan,planEnergy, ...target}=rescale(base,estimate.kcal);
  target.adaptive={from:estimate.from,to:estimate.to,day,profile:estimate.profile,snapshot};
  db.prepare('INSERT OR REPLACE INTO target_log VALUES(:account,?,?,?)').run(day,JSON.stringify(target),targetRevision+1);
}

export function energyAPI(db,method,path,params,data,tools) {
  const match=/^\/api\/(energy|adaptive|activity|fasts)(?:\/([1-9]\d*))?$/.exec(path);
  if(!match) throw new Problem(404,'Unknown tracker.');
  const [,resource,key]=match,id=Number(key??0);
  check(Number.isSafeInteger(id));
  if(method==='GET'&&!id) {
    const rev=revision(db);
    if(resource==='fasts') return {revision:rev,now:Date.now(),
      items:db.prepare('SELECT id,start,end,offset,day FROM fasts WHERE account=:account ORDER BY start DESC').all()};
    const day=params.get('day');
    check(validDay(day)&&resource==='energy');
    const days=tools.report(db,shift(day,-6)<'1900-01-01'?'1900-01-01':shift(day,-6),day,true);
    const recent=db.prepare('SELECT id,name,day,kcal,extra FROM activity_log WHERE account=:account AND day<=? AND day<>? ORDER BY day DESC,id DESC LIMIT 20')
      .all(day,day).map(a=>({...a,extra:!!a.extra}));
    return {revision:rev,imperial:tools.imperial(db),...review(db,day,tools),activity:days.at(-1).activity,recent,
      days:days.map(({day,kcal,energy,details})=>({day,kcal,energy,complete:details.complete}))};
  }
  return transaction(db,()=>{
    const rev=revision(db);
    current(rev===data.revision);
    if(!id && resource==='energy' && method==='PUT') savePolicy(db,data);
    else if(!id && resource==='adaptive' && method==='POST') apply(db,data,tools);
    else if((!id&&method==='POST')||(id&&['PUT','DELETE'].includes(method))) {
      if(resource==='activity') saveActivity(db,method,id,data);
      else if(resource==='fasts') saveFast(db,method,id,data);
      else throw new Problem(405,'Invalid operation.');
    } else throw new Problem(405,'Invalid operation.');
    db.prepare('INSERT OR REPLACE INTO tracking_state VALUES(:account,?)').run(rev+1);
    return {revision:rev+1};
  });
}
