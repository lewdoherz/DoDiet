import {randomBytes,randomUUID,randomInt} from 'node:crypto';
import {Problem} from './db.js';
import {transaction} from './plans.js';
import {check,current,hash,readings,config} from './well.js';
import {defaults,options,replaceDays,lastWeight,measurements} from './sensors.js';
import {validDay,shift,portion} from '../public/shared.js';
import {reminders,clockOK} from '../public/well.js';
import {diary} from './diary.js';
import {readRange} from './journal.js';

const denied=()=>{throw new Problem(403,'This device needs approval for the current account.');};
const one=(db,id)=>db.prepare('SELECT * FROM devices WHERE account=:account AND id=?').get(id);
const all=db=>db.prepare('SELECT * FROM devices WHERE account=:account').all();
const secret=token=>typeof token==='string'&&/^[a-f0-9]{64}$/.test(token)?hash(token):denied();
function detached(db,revision){
  const rows=db.prepare(`SELECT device,count(*) AS n FROM sensor_days WHERE account=:account
    AND device NOT IN (SELECT id FROM devices WHERE account=:account AND state='live' AND ownerRevision=?)
    GROUP BY device ORDER BY device`).all(revision);
  return rows.length?hash(JSON.stringify(rows)):null;
}
const api=p=>new URL('/api/'+p,'http://local');
function summary(db,s,day,time){
  check(validDay(day)&&clockOK(time));
  const data=diary(db,'GET',api('diary?day='+day));
  const result={day};
  if(s.alerts){
    const c=config(db),obs=readings(db,day,day);
    const readingsToday=data.resolved?.weight==null?obs:[...obs,{metric:'scaleWeight'}];
    result.alerts=reminders(c,data,time,readingsToday).map(r=>({kind:r.kind,key:hash(JSON.stringify(r)).slice(0,20)}));
  }
  if(s.widgets){
    const from=shift(day,-6),history=[...measurements(db,from,day)].filter(([,m])=>m.values?.weight!=null).sort(([d],[e])=>d.localeCompare(e));
    const weight=lastWeight(db,day);
    const fast=db.prepare('SELECT start FROM fasts WHERE account=:account AND end IS NULL').get();
    result.widgets={kcal:data.entries.length?Math.round(data.totals.kcal):null,target:data.targets.kcal,water:data.journal.details.water??null,
      kg:weight?.kg,date:weight?.day,goal:data.targets.plan?.goal,imperial:data.imperial,
      trend:Array.from({length:7},(_,i)=>history.find(([d])=>d===shift(from,i))?.[1].values.weight??null),
      fasting:fast?.start??null};
  }
  return result;
}
function outgoing(db,s,day){
  check(validDay(day));
  const rows=[],allowed=k=>s.write.includes(k);
  // Early CSV receipts only have an ID. Food IDs and observation IDs can
  // coincide. In that case exclude both from outgoing transfers.
  const imported=db.prepare("SELECT result FROM receipts WHERE account=:account AND token LIKE 'csv-%'").all()
    .map(r=>JSON.parse(r.result));
  const skip=k=>new Set(imported.filter(r=>!r.type||r.type===k).map(r=>r.id));
  const meals=skip('meal'),readingsFromFiles=skip('reading');
  if(allowed('nutrition'))for(const e of readRange(db,day,day)){
    if(meals.has(e.id)||e.food.imported||e.food.supplement)continue;
    const n=portion(e.food,e.amount,e.unit);
    rows.push({kind:'nutrition',id:String(e.id),time:e.time??'12:00',estimated:!e.time,kcal:n.kcal,protein:n.protein,carbs:n.carbs,fat:n.fat,
      micros:Object.fromEntries(Object.entries(n.micros??{}).filter(([k])=>!e.food.partial?.includes(k)))});
  }
  const rec=db.prepare('SELECT details FROM journal WHERE account=:account AND day=?').get(day);
  const details=JSON.parse(rec?.details??'{}');
  for(const [key,kind] of [['weight','weight'],['bodyFat','fat'],['water','water']])if(allowed(kind)&&details[key]!=null)
    rows.push({kind,id:'day-'+day,time:'12:00',estimated:true,value:details[key]});
  for(const r of readings(db,day,day)){
    if(readingsFromFiles.has(r.id)||r.extra.imported)continue;
    const k=({scaleWeight:'weight',fatReading:'fat'})[r.metric]??r.metric;
    if(allowed(k))rows.push({kind:k,id:'log-'+r.id,time:r.time,value:r.value,second:r.extra.diastolic});
  }
  return {rows};
}
function event(db,d,action){
  const history=JSON.parse(d.history).slice(-19);
  history.push({at:Date.now(),action});
  db.prepare('UPDATE devices SET history=? WHERE account=:account AND id=?').run(JSON.stringify(history),d.id);
}
export function mobile(db,path,data,session,clock=Date.now()){
  check(data&&typeof data==='object');
  const {op,id}=data;
  const account=session.revision;
  if(path==='/api/devices'){
    if(op==='list'){
      const devices=all(db).filter(d=>d.ownerRevision===account&&(d.state==='live'||d.expires>clock&&d.state==='pending'));
      return {...(detached(db,account)?{disconnected:detached(db,account)}:{}),devices:devices.map(d=>({id:d.id,name:d.name,state:d.state,expires:d.expires,revision:d.revision,
        settings:JSON.parse(d.settings),history:JSON.parse(d.history)}))};
    }
    if(op==='clearDetached'){
      check(data.confirm===true&&typeof data.ticket==='string');
      return transaction(db,()=>{
        current(detached(db,account)===data.ticket);
        db.prepare(`DELETE FROM sensor_days WHERE account=:account
          AND device NOT IN (SELECT id FROM devices WHERE account=:account AND state='live' AND ownerRevision=?)`).run(account);
        return {cleared:true};
      });
    }
    if(op==='issue'){
      db.prepare("DELETE FROM devices WHERE account=:account AND (ownerRevision<>? OR state<>'live')").run(account);
      check(all(db).length<10,'Revoke an unused device before pairing another.');
      const code=randomBytes(6).toString('hex').toUpperCase(),expires=clock+300000;
      db.prepare("INSERT INTO devices VALUES(:account,?,?,?,?,'','code',?,?,0,0,'[]')")
        .run(randomUUID(),account,'Android',hash(code),expires,JSON.stringify(defaults));
      return {code,expires};
    }
    check(typeof id==='string');
    const d=one(db,id);
    current(d&&d.ownerRevision===account&&d.revision===data.revision);
    if(op==='revoke'){
      db.prepare('DELETE FROM devices WHERE account=:account AND id=?').run(id);
      return {revoked:true};
    }
    if(op==='approve'){
      current(d.state==='pending'&&clock<d.expires);
      check(typeof data.challenge==='string'&&/^\d{6}$/.test(data.challenge)&&hash(data.challenge)===d.challenge,'Enter the matching number shown on the phone.');
      db.prepare("UPDATE devices SET state='live',challenge='',expires=0,revision=revision+1 WHERE account=:account AND id=?").run(id);
      event(db,d,'Approved');return {confirmed:true};
    }
    if(op==='purge'){
      check(d.state==='live'&&data.confirm===true);
      return transaction(db,()=>{
        db.prepare('DELETE FROM sensor_days WHERE account=:account AND device=?').run(id);
        db.prepare('UPDATE devices SET settings=?,revision=revision+1,generation=generation+1 WHERE account=:account AND id=?').run(JSON.stringify(defaults),id);
        event(db,d,'Imports cleared and sync paused');return {cleared:true};
      });
    }
    throw new Problem(400,'Unknown device action.');
  }
  if(op==='begin'){
    const {code,name}=data;
    check(typeof name==='string'&&/^[\p{L}\p{N} ._-]{1,40}$/u.test(name)&&name.trim()&&typeof code==='string'&&/^[A-F0-9]{12}$/.test(code));
    const d=all(db).find(v=>v.state==='code'&&v.ownerRevision===account&&v.secret===hash(code)&&clock<v.expires);
    if(!d)denied();
    const challenge=String(randomInt(1000000)).padStart(6,'0');
    db.prepare("UPDATE devices SET name=?,secret=?,challenge=?,state='pending',revision=1 WHERE account=:account AND id=?")
      .run(name.trim(),secret(data.token),hash(challenge),d.id);
    return {id:d.id,challenge};
  }
  if(typeof id!=='string')denied();
  const d=one(db,id);
  if(!d||account!==d.ownerRevision||d.secret!==secret(data.token))denied();
  if(op==='unlink'){
    db.prepare('DELETE FROM devices WHERE account=:account AND id=?').run(id);return {revoked:true};
  }
  if(d.state!=='live'){
    if(op==='status'&&clock<d.expires)return {paired:false};
    denied();
  }
  const s=JSON.parse(d.settings);
  if(op==='status')return {paired:true,member:hash(db.prepare('SELECT uid FROM accounts WHERE id=:account').get().uid),revision:d.revision,settings:s,history:JSON.parse(d.history)};
  current(data.revision===d.revision);
  if(op==='configure'){
    const next=options(data.settings);
    for(const peer of all(db))if(peer.id!==id&&peer.state==='live'&&peer.ownerRevision===account){
      const other=JSON.parse(peer.settings);
      check(!next.read.some(k=>other.read.includes(k))&&!next.write.some(k=>other.write.includes(k)),'A different device handles that data type. Disable it there first.');
    }
    db.prepare('UPDATE devices SET settings=?,revision=revision+1,generation=generation+1 WHERE account=:account AND id=?').run(JSON.stringify(next),id);
    event(db,d,'Settings confirmed');return {revision:d.revision+1};
  }
  if(op==='summary')return summary(db,s,data.day,data.time);
  if(op==='start'){
    db.prepare('UPDATE devices SET generation=generation+1 WHERE account=:account AND id=?').run(id);
    return {generation:d.generation+1};
  }
  current(data.generation===d.generation&&d.generation>0);
  if(op==='sync')return transaction(db,()=>replaceDays(db,{id,settings:s},data));
  if(op==='publish')return outgoing(db,s,data.day);
  if(op==='finish'){
    db.prepare('UPDATE devices SET generation=generation+1 WHERE account=:account AND id=?').run(id);
    event(db,d,data.partial===true?'Sync incomplete':'Sync completed');
    return {done:true};
  }
  throw new Problem(400,'Unknown sync action.');
}
