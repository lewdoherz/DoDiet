import {randomUUID} from 'node:crypto';
import {Problem} from './db.js';
import {validDay,portion} from '../public/shared.js';
import {validMeal} from './preferences.js';
import {transaction} from './plans.js';
import {lookup,withIngredients} from './catalog.js';

const pending=new WeakMap();
function check(ok,msg='Check the selected items, date, meal and portions.') {
  if(!ok) throw new Problem(400,msg);
}
function current(ok) {
  if(!ok) throw new Problem(409,'Already handled or changed on another device. Refresh to review.');
}
function selected(db,item) {
  check(Number.isSafeInteger(item?.id));
  const row=db.prepare('SELECT e.*,t.time FROM entries e LEFT JOIN entry_times t ON t.entry=e.id AND t.account=:account WHERE e.account=:account AND e.id=?').get(item.id);
  current(row && row.revision===item.revision);
  return row;
}
function writeTime(db,id,time) {
  if(time===undefined) return;
  if(time===null) db.prepare('DELETE FROM entry_times WHERE account=:account AND entry=?').run(id);
  else {
    check(typeof time==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time));
    db.prepare('INSERT OR REPLACE INTO entry_times VALUES(?,? ,:account)').run(id,time);
  }
}
function remove(db,row) {
  const links=db.prepare('SELECT * FROM copies WHERE account=:account AND (entry=? OR source=?)').all(row.id,row.id);
  db.prepare('DELETE FROM copies WHERE account=:account AND (entry=? OR source=?)').run(row.id,row.id);
  db.prepare('DELETE FROM entries WHERE account=:account AND id=?').run(row.id);
  return {row,links};
}
function restore(db,{removed,added}) {
  for(const id of added) remove(db,selected(db,{id,revision:1}));
  for(const {row:r} of removed) {
    db.prepare('INSERT INTO entries(account,id,day,meal,foodId,snapshot,amount,unit,revision) VALUES(:account,?,?,?,?,?,?,?,?)')
      .run(r.id,r.day,r.meal,r.foodId,r.snapshot,r.amount,r.unit,r.revision+1);
    writeTime(db,r.id,r.time);
  }
  for(const {links} of removed) for(const link of links) {
    // Don't resurrect copy markers for other entries since moved or deleted.
    db.prepare(`INSERT OR IGNORE INTO copies(account,source,day,meal,entry)
      SELECT :account,?,?,?,? WHERE EXISTS(SELECT 1 FROM entries WHERE account=:account AND id=?)
      AND EXISTS(SELECT 1 FROM entries WHERE account=:account AND id=? AND day=? AND meal=?)`)
      .run(link.source,link.day,link.meal,link.entry,link.source,link.entry,link.day,link.meal);
  }
  return {count:removed.length};
}
export function batch(db,session,data) {
  const {action,items,day,meal,time}=data;
  const prior=pending.get(session);
  if(action==='undo') {
    current(prior && prior.owner===db.id && prior.token===data.token && prior.until>Date.now());
    const result=transaction(db,()=>restore(db,prior));
    pending.delete(session);
    return result;
  }
  check(['add','update','copy','delete','expand'].includes(action));
  check(Array.isArray(items) && items.length>0 && items.length<=100,'Choose 1–100 items.');
  if(['update','copy','delete'].includes(action)) check(new Set(items.map(i=>i?.id)).size===items.length);
  const removed=[],added=[];
  transaction(db,()=>{
    const original=action==='expand'?selected(db,data.source):null;
    const recipe=original&&withIngredients(db,JSON.parse(original.snapshot));
    if(original) {
      check(recipe.recipe && recipe.ingredients,'This entry has no saved ingredient list.');
      removed.push(remove(db,original));
    }
    for(const item of items) {
      check(item && typeof item==='object');
      const row=['add','expand'].includes(action)?null:selected(db,item);
      if(action==='delete') {removed.push(remove(db,row));continue;}
      const date=original?.day??day??row?.day,group=original?.meal??meal??row?.meal;
      check(validDay(date)&&validMeal(db,group));
      let food;
      if(row) food=JSON.parse(row.snapshot);
      else if(original && item.index!=null) {
        check(Number.isSafeInteger(item.index) && recipe.ingredients[item.index]);
        food=recipe.ingredients[item.index].food;
      } else {
        food=lookup(db,item.foodId);
        current(food && food.revision===item.foodRevision);
        if(original) check(!food.recipe&&!food.supplement);
      }
      const amount=item.amount??row?.amount,unit=item.unit??row?.unit;
      check(Number.isInteger(unit)&&unit>=0&&unit<food.units.length&&Number.isFinite(amount)&&amount>=.001&&amount<=100000 &&
        portion(food,amount,unit).grams<=100000);
      if(action==='update') {
        db.prepare('UPDATE entries SET day=?,meal=?,amount=?,unit=?,revision=revision+1 WHERE account=:account AND id=?')
          .run(date,group,amount,unit,row.id);
        db.prepare('DELETE FROM copies WHERE account=:account AND entry=? AND (day<>? OR meal<>?)').run(row.id,date,group);
        writeTime(db,row.id,time);
        continue;
      }
      if(action==='copy') {
        check(date!==row.day||group!==row.meal,'Choose another date or meal.');
        current(!db.prepare('SELECT 1 FROM copies WHERE account=:account AND source=? AND day=? AND meal=?').get(row.id,date,group));
      }
      const id=db.prepare('INSERT INTO entries(account,day,meal,foodId,snapshot,amount,unit) VALUES(:account,?,?,?,?,?,?)')
        .run(date,group,food.id,JSON.stringify(food),amount,unit).lastInsertRowid;
      added.push(id);
      writeTime(db,id,original?original.time:time===undefined?row?.time:time);
      if(action==='copy') db.prepare('INSERT INTO copies(account,source,day,meal,entry) VALUES(:account,?,?,?,?)').run(row.id,date,group,id);
    }
  });
  if(!removed.length) return {count:items.length};
  const token=randomUUID();
  pending.set(session,{owner:db.id,token,until:Date.now()+60000,removed,added});
  setTimeout(()=>{if(pending.get(session)?.token===token) pending.delete(session);},61000).unref();
  return {count:items.length,token};
}
