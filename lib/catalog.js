import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {isDeepStrictEqual} from 'node:util';
import { Problem, scope } from './db.js';
import { aliases } from './aliases.js';
import { recipeFood,massUnits,fattyAcids } from '../public/shared.js';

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

const clean = s => s.normalize('NFKC').toLowerCase().normalize('NFD').replace(/u\u0308/g,'v').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const rows = JSON.parse(gunzipSync(readFileSync(new URL('foods.json.gz', import.meta.url))));
const catalog = new Map();
for (const [id, description, kcal, protein, carbs, fat, units, micros] of rows) {
  const name = common.get(id) || description;
  if(micros.fiber!=null && carbs>=micros.fiber) micros.net=+(carbs-micros.fiber).toFixed(6);
  const food = { id: String(id), name, description, kcal, protein, carbs, fat, micros, base: 100, units: [['g', 1], ...units, ['oz', 28.349523125],...massUnits] };
  fattyAcids(food);
  const alias=aliases[id]||'';
  if(alias) food.localName=alias.split(' ')[0];
  catalog.set(food.id, { food, search: clean(name+' '+description+' '+alias+' '+alias.replaceAll(' ','')+' '+(alias.startsWith('生')?'sheng':alias.startsWith('熟')?'shu':'')+alias.replace(/[一-龥 ]/g,'')), popular: common.has(id) });
}

function custom(row) {
  if (!row) return;
  const {account,...fields}=row;
  fields.supplement=!!row.supplement;
  if(row.supplement) return {...fields,id:'c'+row.id,measure:'dose',micros:JSON.parse(row.micros),units:[['dose',1],['serving',row.base]]};
  const units = [[row.measure,1], ['serving',row.base]];
  if (row.measure === 'g') units.push(['oz',28.349523125],...massUnits);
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

// A pre-0.8 entry has no ingredient list. Only recover one when the saved
// recipe still has the same ID, revision, units and complete nutrient snapshot.
export function withIngredients(db,food) {
  if(!food?.recipe || food.ingredients) return food;
  const current=lookup(db,food.id);
  if(!current) return food;
  const {ingredients,...snapshot}=current;
  return isDeepStrictEqual(food,snapshot)?current:food;
}

// Editable starting points in grams. A dish has no assigned nutrition values.
// Its actual ingredient portions and final measured yield determine the result.
export function templates() {
  return [
    ['番茄炒蛋 · Tomato and egg',[[170457,280],[171287,150],[171410,10],[173468,1]]],
    ['蒜蓉西兰花 · Garlic broccoli',[[170379,300],[169230,12],[171410,8],[174529,8]]],
    ['凉拌黄瓜 · Cucumber salad',[[168409,300],[169230,8],[171016,6],[172237,10],[174277,10]]],
    ['虾仁蛋炒饭 · Shrimp fried rice',[[169757,320],[174210,100],[171287,100],[170005,15],[171410,12],[174277,10]]],
    ['香菇青菜 · Shiitake with bok choy',[[170390,300],[169242,90],[169230,6],[171410,10],[174529,12]]],
    ['红豆糯米饭 · Adzuki sticky rice',[[169711,300],[173728,100]]],
    ['青椒肉丝 · Pork with green peppers',[[168249,180],[170427,200],[171410,12],[174277,10],[169231,5]]],
    ['芹菜肉末 · Celery with minced pork',[[169988,250],[167902,120],[171410,8],[174277,10],[169230,6]]],
    ['鱼香茄子 · Garlic and vinegar eggplant',[[169228,350],[167902,60],[171410,18],[169230,10],[172237,12],[174277,12],[169655,5]]],
    ['番茄鸡蛋面 · Tomato and egg noodles',[[168919,340],[170457,200],[171287,100],[170005,10],[171410,8],[173468,1]]],
    ['葱油拌面 · Scallion oil noodles',[[168919,360],[170005,40],[171410,14],[174277,16],[169655,3]]],
    ['蒜泥白肉 · Garlic pork slices',[[167812,200],[169230,15],[168409,130],[171016,5],[174277,12],[172237,8]]],
    ['土豆丝 · Shredded potato stir-fry',[[170026,330],[170427,60],[172237,12],[171410,12],[173468,1]]],
    ['凉拌鸡丝 · Shredded chicken salad',[[171477,180],[168409,160],[170393,60],[171016,8],[172237,8],[174277,12]]],
    ['虾仁炒蛋 · Scrambled eggs with shrimp',[[171287,180],[174210,140],[170005,12],[171410,12],[173468,1]]],
    ['家常豆腐 · Homestyle tofu',[[172475,300],[170108,80],[169230,10],[170005,10],[174277,12],[171410,10]]]
  ].map(([name,items])=>({name,servings:2,items:items.map(([id,amount])=>({food:catalog.get(String(id)).food,amount,unit:0}))}));
}
export function search(db, params) {
  db=scope(db);
  const q = clean(params.get('q') || '');
  if (q.length > 100) throw new Problem(400, 'Search for up to 100 characters.');
  const ingredients=params.get('ingredients')==='1';
  const filter = params.get('filter') || 'all';
  const terms = q.split(' ').filter(Boolean);
  // Permit a preparation prefix even when the source name includes a cut or method.
  const prepared=/^([生熟])(.{2,})$/u.exec(q);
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
  const found = Array.from(catalog.values()).filter(r => matches(r.search) ||
    (prepared && r.food.localName && r.search.includes(prepared[2]) &&
      (prepared[1]==='生'?/\b(raw|uncooked)\b/i.test(r.food.description):/\b(cooked|boiled|roasted|steamed)\b/i.test(r.food.description)))).sort((a,b) => rank(a) - rank(b));
  return [...recipes, ...mine, ...found.slice(0, 60).map(r => r.food)];
}

export function ideaPool(db,filter) {
  if(filter==='recipes' || filter==='favorites') return search(db,new URLSearchParams({filter}));
  if(filter==='mine') return ['custom','recipes'].flatMap(filter=>search(db,new URLSearchParams({filter})));
  const foods=['recent','favorites','recipes','custom','all'].flatMap(filter=>search(db,new URLSearchParams({filter})));
  for(const {food} of catalog.values()) if(food.localName) foods.push(food);
  return [...new Map(foods.map(f=>[f.id,f])).values()];
}

export function remember(db,foods) {
  const recent=db.prepare('SELECT unit,amount,snapshot FROM entries WHERE account=:account AND foodId=? ORDER BY id DESC LIMIT 1');
  return foods.map(food=>{
    const row=recent.get(food.id);
    if(!row) return food;
    const {amount,unit}=row,old=JSON.parse(row.snapshot);
    if(food.revision!==old.revision || JSON.stringify(food.units[unit])!==JSON.stringify(old.units[unit])) return food;
    return {...food,last:{amount,unit}};
  });
}

export function densityPool(db,q,scope) {
  const matches=text=>clean(q).split(' ').every(t=>text.includes(t));
  const mine=['recipes','custom'].flatMap(filter=>search(db,new URLSearchParams({filter,q})));
  if(scope==='mine')return mine;
  if(scope==='recipes')return mine.filter(f=>f.recipe);
  return [...mine,...Array.from(catalog.values()).filter(r=>matches(r.search)).map(r=>r.food)];
}
