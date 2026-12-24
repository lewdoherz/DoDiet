import {validMeal} from './preferences.js';
import { validDay, portion, estimate, plannedEnergy } from '../public/shared.js';
import { Problem } from './db.js';
import { lookup } from './catalog.js';
import { ratePlan } from '../public/metrics.js';

function check(ok, message='Check the meal details.') {
  if (!ok) throw new Problem(400,message);
}
function current(ok) {
  if (!ok) throw new Problem(409,'Already handled or edited on another device. Refresh to see the latest version.');
}
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result=fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
function decode(row) {
  const {account,...fields}=row;
  const model={...fields, items:JSON.parse(row.items)};
  if (row.weekdays) {
    model.weekdays=JSON.parse(row.weekdays);
    model.active=!!row.active;
  }
  return model;
}
function scheduled(rule,day) {
  return rule.active && rule.start<=day && rule.weekdays.includes(new Date(day+'T12:00Z').getUTCDay());
}
export function due(db, day) {
  return db.prepare(`SELECT * FROM repeats r WHERE r.account=:account AND active=1 AND start<=?
    AND NOT EXISTS (SELECT 1 FROM decisions WHERE account=:account AND rule=r.id AND day=?) ORDER BY id`)
    .all(day,day).map(decode).filter(rule=>scheduled(rule,day));
}

function sourceEntry(db,item) {
  check(Number.isSafeInteger(item.entryId));
  const entry=db.prepare('SELECT * FROM entries WHERE account=:account AND id=?').get(item.entryId);
  current(entry && entry.revision===item.entryRevision);
  return entry;
}

// Clients supply references, never nutritional values. Retain old ingredient snapshots
// through edits, even when a food has since changed or disappeared from My foods.
function resolveItems(db,items,previous,recipe) {
  check(Array.isArray(items) && items.length>0 && items.length<=100,'Include 1 to 100 items.');
  return items.map(item=>{
    check(item && typeof item==='object');
    let food;
    if (item.keep!=null) {
      check(Number.isInteger(item.keep) && previous?.items[item.keep]);
      food=previous.items[item.keep].food;
    } else if (item.entryId!=null) {
      food=JSON.parse(sourceEntry(db,item).snapshot);
    } else {
      food=lookup(db,item.foodId);
      current(food && food.revision===item.foodRevision);
    }
    check(!recipe || (!food.recipe&&!food.supplement),'Recipes can contain individual foods only.');
    const {amount,unit}=item;
    check(Number.isInteger(unit) && unit>=0 && unit<food.units.length &&
      Number.isFinite(amount) && amount>=0.001 && amount<=100000 &&
      portion(food,amount,unit).grams<=100000,'Check the portion and unit for each item.');
    return {food,amount,unit};
  });
}

function writePlan(db,table,id,method,data) {
  const previous=id ? db.prepare('SELECT * FROM '+table+' WHERE account=:account AND id=?').get(id) : null;
  if (id) current(previous && previous.revision===data.revision);
  if (method==='DELETE') {
    db.prepare('DELETE FROM '+table+' WHERE account=:account AND id=?').run(id);
    if (table==='recipes') db.prepare('DELETE FROM favorites WHERE account=:account AND foodId=?').run('r'+id);
    if (table==='repeats') db.prepare('DELETE FROM decisions WHERE account=:account AND rule=?').run(id);
    return {deleted:true};
  }
  const name=typeof data.name==='string' && data.name.trim();
  check(name && name.length<=100 && !/[\u0000-\u001f]/.test(name),'Enter a name up to 100 characters.');
  const recipe=table==='recipes';
  const combo=table==='planned' && Number.isSafeInteger(data.comboId)
    ? db.prepare('SELECT * FROM combos WHERE account=:account AND id=?').get(data.comboId):null;
  if(data.comboId!=null) current(!id && combo && combo.revision===data.comboRevision);
  const prior=previous||combo;
  const items=JSON.stringify(resolveItems(db,data.items,prior && decode(prior),recipe));
  let saved=id;
  if(table==='combos'||table==='planned') {
    const planned=table==='planned';
    if(planned) check(validDay(data.day)&&validMeal(db,data.meal));
    const fields=planned?'name,items,meal,day':'name,items';
    const values=planned?[name,items,data.meal,data.day]:[name,items];
    if(id) db.prepare('UPDATE '+table+' SET '+fields.split(',').map(k=>k+'=?').join(',')+
      ',revision=revision+1 WHERE account=:account AND id=?').run(...values,id);
    else saved=db.prepare('INSERT INTO '+table+'(account,'+fields+') VALUES(:account,'+values.map(()=>'?').join(',')+')').run(...values).lastInsertRowid;
    return {id:saved};
  }
  if (recipe) {
    const {servings,yieldG=null}=data;
    check(Number.isFinite(servings) && servings>=0.001 && servings<=10000,'Check servings per batch.');
    check(yieldG===null || (Number.isFinite(yieldG) && yieldG>=0.001 && yieldG<=100000),'Enter a positive finished weight or leave it blank.');
    const values=[name,servings,yieldG,items];
    if (id) db.prepare('UPDATE recipes SET name=?,servings=?,yieldG=?,items=?,revision=revision+1 WHERE account=:account AND id=?').run(...values,id);
    else saved=db.prepare('INSERT INTO recipes(account,name,servings,yieldG,items) VALUES(:account,?,?,?,?)').run(...values).lastInsertRowid;
    return lookup(db,'r'+saved);
  }
  const {meal,start,weekdays,active}=data;
  check(validDay(start) && validMeal(db,meal) && typeof active==='boolean');
  check(Array.isArray(weekdays) && weekdays.length>0 && weekdays.length<=7 &&
    weekdays.every(n=>Number.isInteger(n) && n>=0 && n<7) && new Set(weekdays).size===weekdays.length,
    'Select at least one weekday.');
  const values=[name,meal,start,JSON.stringify(weekdays),items,Number(active)];
  if (id) db.prepare('UPDATE repeats SET name=?,meal=?,start=?,weekdays=?,items=?,active=?,revision=revision+1 WHERE account=:account AND id=?').run(...values,id);
  else saved=db.prepare('INSERT INTO repeats(account,name,meal,start,weekdays,items,active) VALUES(:account,?,?,?,?,?,?)').run(...values).lastInsertRowid;
  return {id:saved};
}

function insert(db,day,meal,{foodId,snapshot,amount,unit}) {
  return db.prepare('INSERT INTO entries(account,day,meal,foodId,snapshot,amount,unit) VALUES(:account,?,?,?,?,?,?)')
    .run(day,meal,foodId,snapshot,amount,unit).lastInsertRowid;
}
function decide(db,id,{day,action,revision}) {
  check(validDay(day) && ['log','skip'].includes(action));
  const rule=due(db,day).find(r=>r.id===id);
  current(rule && revision===rule.revision);
  db.prepare('INSERT INTO decisions(account,rule,day,action) VALUES(:account,?,?,?)').run(id,day,action);
  if (action==='log') for (const {food,amount,unit} of rule.items)
    insert(db,day,rule.meal,{foodId:food.id,snapshot:JSON.stringify(food),amount,unit});
  return {action};
}

function copy(db,{from,sourceMeal,day,meal,items}) {
  check(validDay(day) && validDay(from) && from<day && validMeal(db,meal) && validMeal(db,sourceMeal),
    'Choose an earlier source date and a destination meal.');
  check(Array.isArray(items) && items.length>0 && items.length<=100,'Select 1 to 100 entries.');
  const seen=db.prepare('SELECT entry FROM copies WHERE account=:account AND source=? AND day=? AND meal=?');
  const track=db.prepare('INSERT INTO copies(account,source,day,meal,entry) VALUES(:account,?,?,?,?)');
  for (const item of items) {
    check(item);
    const entry=sourceEntry(db,item);
    current(entry.day===from && entry.meal===sourceMeal);
    if (seen.get(entry.id,day,meal)) throw new Problem(409,'Already copied to this meal. No entries were added.');
    track.run(entry.id,day,meal,insert(db,day,meal,entry));
  }
  return {count:items.length};
}
export function validateRate(data) {
  const plan=ratePlan(data);
  check(!plan.error,plan.error);
  check(data.eligible===true,'Review whether this estimate is suitable.');
  check(!plan.review || data.review===true,'Review the large energy change and confirm before continuing.');
  return plan;
}
function profile(db,method,data) {
  const {settings,revision}=db.prepare('SELECT * FROM profile WHERE account=:account AND id=1').get();
  if (method==='GET') return {settings:JSON.parse(settings),revision};
  current(revision===data.revision);
  const {units,age,sex,activity,height,weight,goal=null,adjustment=0}=data;
  const next={units,age,sex,activity,height,weight,goal};
  if (method==='PUT') {
    const n=estimate(next);
    check(n,'Check age, units, activity and measurements.');
    if(data.rate!==undefined) {
      check(adjustment===0,'Choose one energy plan.');
      const plan=validateRate(data);
      next.rate=plan.reached?0:data.rate;
      next.start=plan.start;
    } else check(adjustment===0 || plannedEnergy(n,adjustment)!=null,'Check the energy adjustment.');
    if(adjustment!==0) next.adjustment=adjustment;
  }
  db.prepare('UPDATE profile SET settings=?,revision=revision+1 WHERE account=:account AND id=1')
    .run(JSON.stringify(method==='DELETE'?null:next));
  return {revision:revision+1};
}

export function planned(db,from,to=from) {
  check(validDay(from)&&validDay(to)&&from<=to);
  return db.prepare('SELECT * FROM planned WHERE account=:account AND day BETWEEN ? AND ? ORDER BY day,id').all(from,to).map(decode);
}
function confirmPlan(db,id,{day,revision,action}) {
  check(validDay(day)&&['log','skip'].includes(action));
  const record=planned(db,day).find(p=>p.id===id);
  current(record && record.revision===revision);
  if(action==='log') for(const {food,amount,unit} of record.items)
    insert(db,day,record.meal,{foodId:food.id,snapshot:JSON.stringify(food),amount,unit});
  db.prepare('DELETE FROM planned WHERE account=:account AND id=?').run(id);
  return {action};
}
function duplicate(db,id,{revision}) {
  const row=db.prepare('SELECT * FROM recipes WHERE account=:account AND id=?').get(id);
  current(row && row.revision===revision);
  const name=row.name.slice(0,93).replace(/[\ud800-\udbff]$/,'')+' · copy';
  const saved=db.prepare('INSERT INTO recipes(account,name,servings,yieldG,items) VALUES(:account,?,?,?,?)')
    .run(name,row.servings,row.yieldG,row.items).lastInsertRowid;
  return {id:saved};
}

export function plans(db,method,path,data) {
  if (path==='/api/profile' && ['GET','PUT','DELETE'].includes(method))
    return method==='GET' ? profile(db,method) : transaction(db,()=>profile(db,method,data));
  if (path==='/api/copy' && method==='POST') return transaction(db,()=>copy(db,data));
  const match=/^\/api\/(recipes|repeats|planned|combos)(?:\/([1-9]\d*)(\/decide|\/duplicate)?)?$/.exec(path);
  if (!match) throw new Problem(404,'Unknown path.');
  const [,table,key,decision]=match;
  const id=Number(key||0);
  check(Number.isSafeInteger(id));
  if(decision==='/duplicate' && method==='POST' && table==='recipes')
    return transaction(db,()=>duplicate(db,id,data));
  if(decision==='/decide' && method==='POST' && table==='planned')
    return transaction(db,()=>confirmPlan(db,id,data));
  if (decision==='/decide' && method==='POST' && table==='repeats')
    return transaction(db,()=>decide(db,id,data));
  if (!decision && method==='GET') {
    if (!key) return db.prepare('SELECT * FROM '+table+' WHERE account=:account ORDER BY id DESC').all().map(decode);
    const row=db.prepare('SELECT * FROM '+table+' WHERE account=:account AND id=?').get(id);
    if (!row) throw new Problem(404,'This item was removed.');
    return decode(row);
  }
  if (!decision && (key ? ['PUT','DELETE'].includes(method) : method==='POST'))
    return transaction(db,()=>writePlan(db,table,id,method,data));
  throw new Problem(405,'Invalid operation.');
}
