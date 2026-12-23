import { meals, nutrients, micro, barcode, validDay, shift, monday, sum, portion, splitMacros } from '../public/shared.js';
import { Problem } from './db.js';
import { lookup, search, savedProduct } from './catalog.js';
import { plans, due } from './plans.js';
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
function readRange(db, from, to) {
  const rows = db.prepare('SELECT id,day,meal,snapshot,amount,unit,revision FROM entries WHERE day BETWEEN ? AND ? ORDER BY id').all(from, to);
  return rows.map(({ snapshot, ...row }) => ({ ...row, food: JSON.parse(snapshot) }));
}
function targets(db) {
  const {ratios,...data} = db.prepare('SELECT kcal,protein,carbs,fat,micros,ratios FROM targets').get();
  return { ...data, micros:JSON.parse(data.micros), ...(ratios?{ratios:JSON.parse(ratios)}:{}) };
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

export function diary(db, method, url, data) {
  const path = url.pathname;
  const params = url.searchParams;
  if (method === 'GET' && path === '/api/foods') return search(db, params);
  if (method === 'GET' && path === '/api/targets') return targets(db);
  if (method === 'GET' && path === '/api/copy') {
    const day=params.get('day');
    requireValid(validDay(day),'Invalid date.');
    return db.prepare('SELECT source,meal FROM copies WHERE day=?').all(day);
  }
  if (method === 'GET' && path === '/api/diary') {
    const day = params.get('day');
    requireValid(validDay(day), 'Invalid date.');
    const start = monday(day);
    const week = readRange(db, start, shift(start, 6));
    const entries = week.filter(e => e.day === day);
    return { day, entries, due:due(db,day), logged: [...new Set(week.map(e => e.day))], totals: sum(entries), targets: targets(db) };
  }
  if (method === 'GET' && path === '/api/trends') {
    const end = params.get('end');
    const count = Number(params.get('days') || 7);
    requireValid(validDay(end) && [7, 30].includes(count));
    const from = shift(end, 1 - count);
    const entries = readRange(db, from, end);
    const days = Array.from({length: count}, (_, i) => {
      const day = shift(from, i);
      const list = entries.filter(e => e.day === day);
      return { day, count: list.length, ...sum(list) };
    });
    return { days, targets: targets(db) };
  }
  if (method === 'PUT' && path === '/api/targets') {
    const current=targets(db);
    if (data.previous !== undefined && !isDeepStrictEqual(data.previous,current))
      throw new Problem(409,'Targets changed on another device. Refresh the page before applying your changes.');
    // Null deliberately switches to fixed grams. Missing mode retains the saved preference.
    const ratios = data.ratios===undefined ? current.ratios??null : data.ratios;
    const kcal=number(data.kcal,1,50000);
    const grams=ratios===null ? nutrients.slice(1).map(k=>number(data[k],1,5000)) : splitMacros(kcal,ratios);
    requireValid(grams,'Check the macro split. Use 100% and 1–5,000 grams per macro.');
    const micros=micronutrients(data.micros,JSON.stringify(current.micros),true);
    db.prepare('UPDATE targets SET kcal=?,protein=?,carbs=?,fat=?,micros=?,ratios=?')
      .run(kcal,...grams,micros,ratios===null?null:JSON.stringify(ratios));
    return targets(db);
  }
  const match = /^\/api\/(foods|entries)(?:\/(\d+))?$/.exec(path);
  if (!match) return plans(db,method,path,data);
  const table = match[1];
  const id = Number(match[2]);
  if (!(method === 'POST' && !match[2]) && !(['PUT','DELETE'].includes(method) && id > 0))
    throw new Problem(405, 'Invalid operation.');
  if (id) number(data.revision, 1, Number.MAX_SAFE_INTEGER);
  if (method === 'DELETE') {
    changed(db.prepare('DELETE FROM ' + table + ' WHERE id=? AND revision=?').run(id, data.revision));
    if (table==='entries') db.prepare('DELETE FROM copies WHERE entry=? OR source=?').run(id,id);
    return { deleted: true };
  }
  if (table === 'foods') {
    const name = typeof data.name === 'string' && data.name.trim();
    requireValid(name && name.length <= 100 && !/[\u0000-\u001f]/.test(name), 'Enter a food name up to 100 characters.');
    const prev = id ? db.prepare('SELECT * FROM foods WHERE id=?').get(id) : null;
    const raw = data.barcode === undefined ? prev?.barcode : data.barcode;
    const code = raw == null || raw === '' ? null : barcode(raw);
    requireValid(raw == null || raw === '' || code, 'Check the barcode digits and check digit.');
    if (code) {
      const other = savedProduct(db,code);
      if (other && other.id !== 'c'+id) throw new Problem(409,'This barcode is already in My foods. Scan again to use it.');
    }
    const measure = data.measure ?? prev?.measure ?? 'g';
    requireValid(['g','ml'].includes(measure));
    const source = prev?.source ?? data.source ?? null;
    requireValid(source === null || (typeof source === 'string' && barcode(source) === source));
    const values = [name, number(data.base, 0.1, 10000), ...nutrients.map(k => number(data[k], 0, 100000)),
      micronutrients(data.micros,prev?.micros), measure, code, source];
    let saved = id;
    if (id) {
      changed(db.prepare('UPDATE foods SET name=?,base=?,kcal=?,protein=?,carbs=?,fat=?,micros=?,measure=?,barcode=?,source=?,revision=revision+1 WHERE id=? AND revision=?')
        .run(...values, id, data.revision));
    } else {
      saved = db.prepare('INSERT INTO foods(name,base,kcal,protein,carbs,fat,micros,measure,barcode,source) VALUES(?,?,?,?,?,?,?,?,?,?)').run(...values).lastInsertRowid;
    }
    return lookup(db, 'c' + saved);
  }
  requireValid(validDay(data.day) && meals.includes(data.meal), 'Choose a date and meal.');
  const old = id && db.prepare('SELECT snapshot FROM entries WHERE id=?').get(id);
  if (id && !old) throw new Problem(409, 'Entry missing. Please refresh.');
  const food = id ? JSON.parse(old.snapshot) : lookup(db, data.foodId);
  requireValid(food, 'Food unavailable. Please select another.');
  if (!id && food.revision !== data.foodRevision) throw new Problem(409, 'Food changed. Please select it again.');
  requireValid(Number.isInteger(data.unit) && data.unit >= 0 && data.unit < food.units.length, 'Choose a portion unit.');
  number(data.amount, 0.001, 100000);
  requireValid(portion(food, data.amount, data.unit).grams <= 100000, 'Portion is too large.');
  const values = [data.day, data.meal, data.amount, data.unit];
  if (id) {
    changed(db.prepare('UPDATE entries SET day=?,meal=?,amount=?,unit=?,revision=revision+1 WHERE id=? AND revision=?')
      .run(...values, id, data.revision));
    db.prepare('DELETE FROM copies WHERE entry=? AND (day<>? OR meal<>?)').run(id,data.day,data.meal);
    return { id };
  }
  const result = db.prepare('INSERT INTO entries(day,meal,amount,unit,foodId,snapshot) VALUES (?,?,?,?,?,?)')
    .run(...values, food.id, JSON.stringify(food));
  return { id: result.lastInsertRowid };
}
