import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Problem, scope } from './db.js';
import { aliases } from './aliases.js';
import { recipeFood } from '../public/shared.js';

// Shorter labels for a few common choices. Retain original names for search.
const common = new Map([
  [173944, 'Banana'], [173424, 'Egg, hard-boiled'], [171477, 'Chicken breast, roasted'],
  [168878, 'White rice, cooked'], [171688, 'Apple with skin'], [171705, 'Avocado'],
  [170894, 'Greek yogurt, plain nonfat'], [173904, 'Rolled oats, dry'],
  [171711, 'Blueberries'], [172688, 'Whole wheat bread'], [170567, 'Almonds'],
  [175168, 'Atlantic salmon, farmed, cooked'], [171413, 'Olive oil'],
  [170379, 'Broccoli, raw'], [174266, 'Peanut butter, smooth salted'],
  [171265, 'Whole milk with vitamin D'], [173905, 'Oatmeal, cooked with water'],
  [167762, 'Strawberries'], [171890, 'Brewed coffee'], [169737, 'Pasta, cooked, unsalted'],
  [168483, 'Sweet potato, baked, flesh only'], [168462, 'Spinach, raw'], [170457, 'Red tomato, raw']
]);

const clean = s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const rows = JSON.parse(gunzipSync(readFileSync(new URL('foods.json.gz', import.meta.url))));
const catalog = new Map();
for (const [id, description, kcal, protein, carbs, fat, units, micros] of rows) {
  const name = common.get(id) || description;
  if(micros.fiber!=null && carbs>=micros.fiber) micros.net=+(carbs-micros.fiber).toFixed(6);
  const food = { id: String(id), name, description, kcal, protein, carbs, fat, micros, base: 100, units: [['g', 1], ...units, ['oz', 28.349523125]] };
  const alias=aliases[id]||'';
  if(alias) food.localName=alias.split(' ')[0];
  catalog.set(food.id, { food, search: clean(name+' '+description+' '+alias+' '+alias.replaceAll(' ','')), popular: common.has(id) });
}

function custom(row) {
  if (!row) return;
  const {account,...fields}=row;
  fields.supplement=!!row.supplement;
  if(row.supplement) return {...fields,id:'c'+row.id,measure:'dose',micros:JSON.parse(row.micros),units:[['dose',1],['serving',row.base]]};
  const units = [[row.measure,1], ['serving',row.base]];
  if (row.measure === 'g') units.push(['oz',28.349523125]);
  return { ...fields, id:'c'+row.id, micros:JSON.parse(row.micros), units };
}
export function savedProduct(db, code) {
  db=scope(db);
  return custom(db.prepare('SELECT * FROM foods WHERE account=:account AND gtin=?').get(code.padStart(14,'0')));
}
export function lookup(db, id) {
  db=scope(db);
  if (typeof id !== 'string') return;
  if (/^r\d+$/.test(id)) {
    const row = db.prepare('SELECT * FROM recipes WHERE account=:account AND id=?').get(id.slice(1));
    return row && recipeFood({...row,items:JSON.parse(row.items)});
  }
  if (id.startsWith('c')) return custom(db.prepare('SELECT * FROM foods WHERE account=:account AND id=?').get(id.slice(1)));
  return catalog.get(id)?.food;
}

export function search(db, params) {
  db=scope(db);
  const q = clean(params.get('q') || '');
  if (q.length > 100) throw new Problem(400, 'Search for up to 100 characters.');
  const ingredients=params.get('ingredients')==='1';
  const filter = params.get('filter') || 'all';
  const terms = q.split(' ').filter(Boolean);
  const matches = text => terms.every(term => text.includes(term) || (term.length > 3 && term.endsWith('s') && text.includes(term.slice(0, -1))));
  if (['recent','frequent','favorites'].includes(filter)) {
    const sql=filter==='favorites'?'SELECT foodId FROM favorites WHERE account=:account ORDER BY rowid DESC':
      'SELECT foodId FROM entries WHERE account=:account GROUP BY foodId ORDER BY '+(filter==='frequent'?'COUNT(*) DESC,':'')+'MAX(id) DESC LIMIT 100';
    return db.prepare(sql).all().map(r=>lookup(db,r.foodId))
      .filter(f=>f && (!ingredients || (!f.recipe&&!f.supplement)) && matches(catalog.get(f.id)?.search??clean(f.name)));
  }
  const mine = db.prepare('SELECT * FROM foods WHERE account=:account ORDER BY id DESC').all()
    .filter(r => (!ingredients||!r.supplement) && matches(clean(r.name + ' ' + (r.barcode || '')))).map(custom);
  if(filter==='supplements') return mine.filter(f=>f.supplement);
  if (filter === 'custom') return mine;
  const recipes = params.get('ingredients')==='1' ? [] : db.prepare('SELECT * FROM recipes WHERE account=:account ORDER BY id DESC').all()
    .filter(r=>matches(clean(r.name))).map(r=>recipeFood({...r,items:JSON.parse(r.items)}));
  if (filter === 'recipes') return recipes;
  if (!q) {
    const recent = search(db, new URLSearchParams({ filter: 'recent' })).filter(f=>!ingredients||(!f.recipe&&!f.supplement));
    const suggested = [...recent.slice(0, 6), ...recipes.slice(0,4), ...mine.slice(0, 4), ...Array.from(common.keys(), id => catalog.get(String(id)).food)];
    return [...new Map(suggested.map(f => [f.id, f])).values()];
  }
  const rank = r => (r.food.localName?.includes(q)?-200:0) + (r.popular ? -500 : 0) + (r.search.startsWith(q) ? -250 : 0) + r.food.name.length;
  const found = Array.from(catalog.values()).filter(r => matches(r.search)).sort((a,b) => rank(a) - rank(b));
  return [...recipes, ...mine, ...found.slice(0, 60).map(r => r.food)];
}
