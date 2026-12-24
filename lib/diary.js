import {measureAPI,measurements} from './sensors.js';
import {well,config} from './well.js';
import {transfer} from './transfer.js';
import {preferences,savePreferences,validMeal} from './preferences.js';
import {batch} from './batch.js';
import {ideas} from '../public/nutrition.js';
import { nutrients, micro, barcode, validDay, shift, monday, sum, portion, splitMacros } from '../public/shared.js';
import { Problem, scope } from './db.js';
import { lookup, search, savedProduct, ideaPool, remember, templates, withIngredients } from './catalog.js';
import { plans, due, planned, transaction, validateRate } from './plans.js';
import { readRange, journal, track, dayEnergy, targetAt, baseAt, targetRevision, imperial, report } from './journal.js';
import {profileEnergy} from '../public/balance.js';
import { isDeepStrictEqual } from 'node:util';

function requireValid(ok, message = 'Check the values and try again.') {
  if (!ok) throw new Problem(400, message);
}
function number(value, min, max) {
  requireValid(Number.isFinite(value) && value >= min && value <= max);
  return value;
}
function changed(result) {
  if (!result.changes) throw new Problem(409, 'This item changed on another device. Refresh and try again.');
}
function micronutrients(data, previous, goal=false) {
  if (data === undefined) return previous || '{}';
  requireValid(data && typeof data === 'object' && !Array.isArray(data));
  for (const [k,n] of Object.entries(data)) {
    requireValid(Object.hasOwn(micro,k), 'Check the nutrient name.');
    number(n,goal ? 0.000001 : 0,100000000);
  }
  return JSON.stringify(data);
}

export function diary(db, method, url, data, session=db) {
  db=scope(db);
  const path = url.pathname;
  const params = url.searchParams;
  if(/^\/api\/(wellness|observations|progress|recovery|annotations|density)(\/|$)/.test(path)) return well(db,method,path,params,data);
  if(['/api/locker','/api/sync','/api/csv'].includes(path))return transfer(db,method,path,data);
  if(path==='/api/measurements')return measureAPI(db,method,params,data);
  if(path==='/api/templates' && method==='GET') return templates();
  if(path==='/api/preferences') {
    if(method==='GET') return preferences(db);
    if(method==='PUT') return savePreferences(db,data);
  }
  if(path==='/api/batch' && method==='POST') return batch(db,session,data);
  if(path==='/api/ideas' && method==='GET') {
    const day=params.get('day'),budget=Number(params.get('budget'));
    requireValid(validDay(day) && budget>0 && budget<=100000);
    return ideas(ideaPool(db,params.get('filter')),readRange(db,day,day),targetAt(db,day),budget,config(db).priorities);
  }
  if (method === 'GET' && path === '/api/foods') {
    const saved=new Set(db.prepare('SELECT foodId FROM favorites WHERE account=:account').all().map(r=>r.foodId));
    const foods=search(db,params);
    return (params.get('remember')==='1'?remember(db,foods):foods).map(f=>saved.has(f.id)?{...f,favorite:true}:f);
  }
  if (/^\/api\/(favorites|dashboard|report|journal|history|cycle|energy|adaptive|activity|fasts|(?:activity|fasts)\/\d+)$/.test(path)) return track(db,method,path,params,data);
  if (method === 'GET' && path === '/api/targets') {
    const day=params.get('day')??'2199-12-31';
    requireValid(validDay(day));
    return targetAt(db,day);
  }
  if (method === 'GET' && path === '/api/copy') {
    const day=params.get('day');
    requireValid(validDay(day),'Invalid date.');
    return db.prepare('SELECT source,meal FROM copies WHERE account=:account AND day=?').all(day);
  }
  if(method==='GET' && path==='/api/calendar') {
    const day=params.get('day');
    requireValid(validDay(day));
    const start=monday(day),from=start<'1900-01-01'?'1900-01-01':start;
    const end=shift(start,6),to=end>'2199-12-31'?'2199-12-31':end;
    return {from,to,items:planned(db,from,to)};
  }
  if (method === 'GET' && path === '/api/diary') {
    const day = params.get('day');
    requireValid(validDay(day), 'Invalid date.');
    const start = monday(day);
    const week = readRange(db, start, shift(start, 6));
    const entries = week.filter(e => e.day === day), totals=sum(entries);
    for(const e of entries) e.food=withIngredients(db,e.food);
    return { day, entries, planned:planned(db,day), due:due(db,day), logged: [...new Set(week.map(e => e.day))], totals,
      ...dayEnergy(db,day,entries.length?totals.kcal:null),
      fasting:!!db.prepare('SELECT 1 FROM fasts WHERE account=:account AND end IS NULL').get(),
      resolved:measurements(db,day,day).get(day)?.values??{},journal:journal(db,day),imperial:imperial(db) };
  }
  if (method === 'GET' && path === '/api/trends') {
    const end = params.get('end');
    const count = Number(params.get('days') || 7);
    requireValid(validDay(end) && [7, 30].includes(count));
    const from = shift(end, 1 - count);
    return { days:report(db,from,end), targets:targetAt(db,end) };
  }
  if (method === 'PUT' && path === '/api/targets') {
    const day=data.day===undefined?new Date().toISOString().slice(0,10):data.day;
    requireValid(validDay(day));
    requireValid(!data.exerciseCredit,'Edit the base target before any exercise credit.');
    const current=baseAt(db,day),revision=targetRevision(db);
    if ((data.previous !== undefined && !isDeepStrictEqual(data.previous,current)) ||
        (data.revision!==undefined && data.revision!==revision))
      throw new Problem(409,'Targets changed on another device. Refresh the page before applying your changes.');
    // Null deliberately switches to fixed grams. Missing mode retains the saved preference.
    const ratios = data.ratios===undefined ? current.ratios??null : data.ratios;
    const kcal=number(data.kcal,1,50000);
    const grams=ratios===null ? nutrients.slice(1).map(k=>number(data[k],1,5000)) : splitMacros(kcal,ratios);
    requireValid(grams,'Check the macro split. Use 100% and 1–5,000 grams per macro.');
    const micros=micronutrients(data.micros,JSON.stringify(current.micros),true);
    const next={kcal,protein:grams[0],carbs:grams[1],fat:grams[2],micros:JSON.parse(micros),...(ratios?{ratios}:{})};
    const maxima=JSON.parse(micronutrients(data.maxima,JSON.stringify(current.maxima??{})));
    for(const [key,n] of Object.entries(maxima))
      requireValid(n>=(next.micros[key]??0),'Each upper limit must be at least its minimum.');
    if(Object.keys(maxima).length) next.maxima=maxima;
    if(data.ratePreview!=null) {
      const preview=data.ratePreview;
      const plan=validateRate(preview);
      requireValid(plan.target===kcal && day===plan.start,'Reopen Goal Rate to preview this date and target.');
      if(preview.revision!==db.prepare('SELECT revision FROM profile WHERE account=:account').get().revision)
        throw new Problem(409,'Profile changed. Reopen Goal Rate to refresh.');
      next.plan=plan;
      next.planEnergy=profileEnergy(preview);
    } else if(current.kcal===kcal && !data.clearPlan) {
      for(const key of ['plan','planEnergy','adaptive']) if(current[key]) next[key]=current[key];
    }
    db.prepare('INSERT OR REPLACE INTO target_log VALUES(:account,?,?,?)').run(day,JSON.stringify(next),revision+1);
    return next;
  }
  const match = /^\/api\/(foods|entries)(?:\/(\d+))?$/.exec(path);
  if (!match) return plans(db,method,path,data);
  const table = match[1];
  const id = Number(match[2]);
  if (!(method === 'POST' && !match[2]) && !(['PUT','DELETE'].includes(method) && id > 0))
    throw new Problem(405, 'Invalid operation.');
  if (id) number(data.revision, 1, Number.MAX_SAFE_INTEGER);
  if (method === 'DELETE') {
    changed(db.prepare('DELETE FROM ' + table + ' WHERE account=:account AND id=? AND revision=?').run(id, data.revision));
    if (table==='entries') db.prepare('DELETE FROM copies WHERE account=:account AND (entry=? OR source=?)').run(id,id);
    else db.prepare('DELETE FROM favorites WHERE account=:account AND foodId=?').run('c'+id);
    return { deleted: true };
  }
  if (table === 'foods') {
    const name = typeof data.name === 'string' && data.name.trim();
    requireValid(name && name.length <= 100 && !/[\u0000-\u001f]/.test(name), 'Enter a food name up to 100 characters.');
    const prev = id ? db.prepare('SELECT * FROM foods WHERE account=:account AND id=?').get(id) : null;
    const raw = data.barcode === undefined ? prev?.barcode : data.barcode;
    const code = raw == null || raw === '' ? null : barcode(raw);
    requireValid(raw == null || raw === '' || code, 'Check the barcode digits and check digit.');
    if (code) {
      const other = savedProduct(db,code);
      if (other && other.id !== 'c'+id) throw new Problem(409,'This barcode is already in My foods. Scan again to use it.');
    }
    const supplement=data.supplement??!!prev?.supplement;
    requireValid(typeof supplement==='boolean');
    const basis=data.basis??prev?.basis??'unknown';
    requireValid(['unknown','total','available'].includes(basis));
    const amounts=JSON.parse(micronutrients(data.micros,prev?.micros));
    if(basis==='total' && amounts.fiber!=null) {
      requireValid(amounts.fiber<=data.carbs,'Fiber cannot exceed total carbohydrates.');
      amounts.net=+(data.carbs-amounts.fiber).toFixed(6);
    } else if(basis==='available') amounts.net=data.carbs;
    else delete amounts.net;
    const measure = supplement?'g':data.measure ?? prev?.measure ?? 'g';
    requireValid(['g','ml'].includes(measure));
    const source = prev?.source ?? data.source ?? null;
    requireValid(source === null || (typeof source === 'string' && barcode(source) === source));
    const values = [name, number(data.base, 0.1, 10000), ...nutrients.map(k => number(data[k], 0, 100000)),
      JSON.stringify(amounts), measure, code, source, Number(supplement), basis];
    let saved = id;
    if (id) {
      changed(db.prepare('UPDATE foods SET name=?,base=?,kcal=?,protein=?,carbs=?,fat=?,micros=?,measure=?,barcode=?,source=?,supplement=?,basis=?,revision=revision+1 WHERE account=:account AND id=? AND revision=?')
        .run(...values, id, data.revision));
    } else {
      saved = db.prepare('INSERT INTO foods(account,name,base,kcal,protein,carbs,fat,micros,measure,barcode,source,supplement,basis) VALUES(:account,?,?,?,?,?,?,?,?,?,?,?,?)').run(...values).lastInsertRowid;
    }
    return lookup(db, 'c' + saved);
  }
  requireValid(validDay(data.day) && validMeal(db,data.meal), 'Choose a date and meal.');
  const old = id && db.prepare('SELECT snapshot FROM entries WHERE account=:account AND id=?').get(id);
  if (id && !old) throw new Problem(409, 'Entry missing. Please refresh.');
  const food = id ? JSON.parse(old.snapshot) : lookup(db, data.foodId);
  requireValid(food, 'Food unavailable. Please select another.');
  if (!id && food.revision !== data.foodRevision) throw new Problem(409, 'Food changed. Please select it again.');
  requireValid(Number.isInteger(data.unit) && data.unit >= 0 && data.unit < food.units.length, 'Choose a portion unit.');
  number(data.amount, 0.001, 100000);
  requireValid(portion(food, data.amount, data.unit).grams <= 100000, 'Portion is too large.');
  const values = [data.day, data.meal, data.amount, data.unit];
  requireValid(data.time==null || (typeof data.time==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(data.time)),'Check the meal time.');
  return transaction(db,()=>{
    const saved=saveEntry();
    if(data.time) db.prepare('INSERT OR REPLACE INTO entry_times VALUES(?,? ,:account)').run(saved.id,data.time);
    else if(data.time===null) db.prepare('DELETE FROM entry_times WHERE account=:account AND entry=?').run(saved.id);
    return saved;
  });
  function saveEntry() {
  if (id) {
    changed(db.prepare('UPDATE entries SET day=?,meal=?,amount=?,unit=?,revision=revision+1 WHERE account=:account AND id=? AND revision=?')
      .run(...values, id, data.revision));
    db.prepare('DELETE FROM copies WHERE account=:account AND entry=? AND (day<>? OR meal<>?)').run(id,data.day,data.meal);
    return { id };
  }
  const result = db.prepare('INSERT INTO entries(account,day,meal,amount,unit,foodId,snapshot) VALUES(:account,?,?,?,?,?,?)')
    .run(...values, food.id, JSON.stringify(food));
  return { id: result.lastInsertRowid };
  }
}
