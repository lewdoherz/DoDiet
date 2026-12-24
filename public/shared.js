export const meals = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
export const nutrients = ['kcal', 'protein', 'carbs', 'fat'];
export const labels = { kcal: 'Calories', protein: 'Protein', carbs: 'Carbs', fat: 'Fat' };

// Stable field, label, diary unit, USDA nutrient ID, Open Food Facts normalized key.
// Keep distinct definitions (e.g. retinol activity equivalents) separate.
export const micro = {
  a: ['Vitamin A (RAE)','µg',1106],
  b1: ['B1 · Thiamin','mg',1165,'vitamin-b1'],
  b2: ['B2 · Riboflavin','mg',1166,'vitamin-b2'],
  b3: ['B3 · Niacin','mg',1167,'vitamin-pp'],
  b6: ['Vitamin B6','mg',1175,'vitamin-b6'],
  folate: ['Folate, total','µg',1177,'folates'],
  b12: ['Vitamin B12','µg',1178,'vitamin-b12'],
  c: ['Vitamin C','mg',1162,'vitamin-c'],
  d: ['Vitamin D','µg',1114,'vitamin-d'],
  e: ['Vitamin E','mg',1109,'vitamin-e'],
  k: ['Vitamin K','µg',1185,'vitamin-k'],
  calcium: ['Calcium','mg',1087,'calcium'],
  copper: ['Copper','mg',1098,'copper'],
  iron: ['Iron','mg',1089,'iron'],
  magnesium: ['Magnesium','mg',1090,'magnesium'],
  manganese: ['Manganese','mg',1101,'manganese'],
  phosphorus: ['Phosphorus','mg',1091,'phosphorus'],
  potassium: ['Potassium','mg',1092,'potassium'],
  selenium: ['Selenium','µg',1103,'selenium'],
  sodium: ['Sodium','mg',1093,'sodium'],
  zinc: ['Zinc','mg',1095,'zinc'],
  b5:['B5 · Pantothenic acid','mg',1170,'pantothenic-acid'],
  choline:['Choline','mg',1180],
  carotene:['Beta-carotene','µg',1107],
  lutein:['Lutein + zeaxanthin','µg',1123],
  iodine:['Iodine','µg',null,'iodine'],
  biotin:['Biotin','µg',null,'biotin'],
  fiber:['Dietary fiber','g',1079,'fiber'],
  net:['Net carbs','g'],
  sugar:['Total sugars','g',2000,'sugars'],addedSugar:['Added sugars','g',null,'added-sugars'],
  starch:['Starch','g',1009,'starch'],polyols:['Sugar alcohols','g',null,'polyols'],
  glucose:['Glucose','g',1011],fructose:['Fructose','g',1012],lactose:['Lactose','g',1013],
  maltose:['Maltose','g',1014],sucrose:['Sucrose','g',1010],galactose:['Galactose','g',1075],
  saturated:['Saturated fat','g',1258,'saturated-fat'],mono:['Monounsaturated fat','g',1292,'monounsaturated-fat'],
  poly:['Polyunsaturated fat','g',1293,'polyunsaturated-fat'],trans:['Trans fat','g',1257,'trans-fat'],
  cholesterol:['Cholesterol','mg',1253,'cholesterol'],
  omega3:['Omega-3','g',null,'omega-3-fat'],omega6:['Omega-6','g',null,'omega-6-fat'],
  ala:['ALA','g',1404,'alpha-linolenic-acid'],epa:['EPA','g',1278,'eicosapentaenoic-acid'],
  dha:['DHA','g',1272,'docosahexaenoic-acid'],dpa:['DPA (n-3)','g',1280],
  la:['Linoleic acid','g',1316,'linoleic-acid'],gla:['Gamma-linolenic acid','g',1321],
  aa:['Arachidonic acid','g',1408],dihomo:['DGLA','g',1406],
  ...Object.fromEntries(['Tryptophan','Threonine','Isoleucine','Leucine','Lysine','Methionine','Cystine',
    'Phenylalanine','Tyrosine','Valine','Arginine','Histidine','Alanine','Aspartic acid','Glutamic acid',
    'Glycine','Proline','Serine','Hydroxyproline'].map((label,i)=>[label.split(' ')[0].toLowerCase(),[label,'g',1210+i]])),
  fluoride:['Fluoride','µg',1099],retinol:['Retinol','µg',1105],lycopene:['Lycopene','µg',1122],
  caffeine:['Caffeine','mg',1057,'caffeine'],alcohol:['Alcohol (ethanol)','g',1018],
  theobromine:['Theobromine','mg',1058],betaine:['Betaine','mg',1198]
};
export const microKeys = Object.keys(micro);
export const groups = {
  Vitamins:[...microKeys.slice(0,11),'b5','biotin','choline','retinol','carotene','lutein','lycopene'],
  Minerals:[...microKeys.slice(11,21),'iodine','fluoride'],
  Carbohydrates:['fiber','net',...microKeys.slice(29,39)],
  'Fats & cholesterol':microKeys.slice(39,54),
  'Amino acids':microKeys.slice(54,73),
  'Other compounds':['caffeine','alcohol','theobromine','betaine']
};
export const massUnits=[['两 · liang',50],['斤 · jin',500]];
// Individual isomers never imply a complete family total. Keep partial sums separate.
export function fattyAcids(food) {
  for(const [key,parts] of [['omega3',['ala','epa','dha','dpa']],['omega6',['la','gla','aa','dihomo']]]) {
    if(food.micros[key]!=null) continue;
    const sum=parts.reduce((n,k)=>n+(food.micros[k]??0),0);
    if(sum>0) {
      food.micros[key]=+sum.toFixed(8);
      (food.partial??=[]).push(key);
    }
  }
  return food;
}
for (const [key,[name]] of Object.entries(micro)) labels[key] = name;

// Expand scanner-reported UPC-E before applying the normal GTIN check.
export function expandUPC(code) {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const [n,a,b,c,d,e,f,check] = code;
  const middle = f <= '2' ? a+b+f+'0000'+c+d+e
    : f === '3' ? a+b+c+'00000'+d+e
    : f === '4' ? a+b+c+d+'00000'+e : a+b+c+d+e+'0000'+f;
  return n+middle+check;
}
export function barcode(raw, format='') {
  if (typeof raw !== 'string' || raw.length > 32) return null;
  let code = raw.replace(/[ -]/g,'');
  if (format === 'upc_e') code = expandUPC(code);
  if (!code || !/^(?:\d{8}|\d{12,14})$/.test(code) || /^0+$/.test(code)) return null;
  let total = 0;
  for (let i=0; i<code.length; i++) total += Number(code[code.length-1-i]) * (i%2 ? 3 : 1);
  return total % 10 ? null : code;
}

// Diary days are local calendar keys, independent of server timezone and DST.
export function shift(day, offset) {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
export function monday(day) {
  return shift(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
}
export function validDay(day) {
  return typeof day === 'string' && /^(19|20|21)\d\d-\d\d-\d\d$/.test(day)
    && Number.isFinite(Date.parse(day)) && shift(day, 0) === day;
}
export function portion(food, amount, unit) {
  const grams = amount * food.units[unit][1];
  const values = { grams, micros:{} };
  for (const key of nutrients) values[key] = food[key] * grams / food.base;
  for (const key of microKeys) if (Number.isFinite(food.micros?.[key]))
    values.micros[key] = food.micros[key] * grams / food.base;
  return values;
}
export function sum(entries) {
  const values = { kcal: 0, protein: 0, carbs: 0, fat: 0, micros:{}, reported:{} };
  for (const entry of entries) {
    const part = portion(entry.food, entry.amount, entry.unit);
    for (const key of nutrients) values[key] += part[key];
    for (const [key,n] of Object.entries(part.micros)) {
      values.micros[key] = (values.micros[key] ?? 0) + n;
      values.reported[key] = (values.reported[key] ?? 0) + 1;
      if (entry.food.partial?.includes(key)) (values.partial ??= {})[key] = true;
    }
  }
  return values;
}

// A recipe's nutrition describes the full batch. Only a measured yield enables grams.
export function recipeFood({ id, revision, name, servings, yieldG, items }) {
  const { reported, partial:incomplete, ...totals } = sum(items);
  const partial = Object.keys(reported).filter(k => reported[k] < items.length || incomplete?.[k]);
  return { ...totals, partial, recipe:true, ingredients:items, id:'r'+id, revision, name, servings, yieldG,
    measure:yieldG ? 'g' : 'serving', base:yieldG ?? servings,
    units:yieldG ? [['g',1],['serving',yieldG/servings]] : [['serving',1]] };
}

export const activities = [
  ['Sedentary',1.2], ['Lightly active',1.375], ['Moderately active',1.5], ['Very active',1.9]
];
export const lb = 0.45359237, inch = 2.54;
export function estimate({ age, sex, activity, height, weight, goal, units }) {
  const inRange = (x,a,b) => Number.isFinite(x) && x>=a && x<=b;
  if (!['metric','imperial'].includes(units) || !['female','male'].includes(sex)
    || !Number.isInteger(age) || !inRange(age,19,78) || !Number.isInteger(activity) || !activities[activity]
    || !inRange(height,1,300) || !inRange(weight,1,1500) || (goal!=null && !inRange(goal,1,1500))) return null;
  const kg=weight*(units==='metric'?1:lb), cm=height*(units==='metric'?1:inch);
  if (!inRange(kg,25,500) || !inRange(cm,100,250)
    || (goal!=null && !inRange(goal*(units==='metric'?1:lb),25,500))) return null;
  // Mifflin–St Jeor, simplified resting energy equation, PMID 2305711.
  const resting=10*kg+6.25*cm-5*age+(sex==='male'?5:-161);
  const factor=activities[activity][1];
  return { kg, cm, resting:Math.round(resting), factor, kcal:Math.round(resting*factor) };
}

// Guardrails on the optional preview only. They are not personal intake advice.
export function plannedEnergy(n,adjustment=0) {
  if (!n || !Number.isInteger(adjustment) || Math.abs(adjustment)>Math.min(500,n.kcal*0.2)) return null;
  const target=n.kcal+adjustment;
  return target>=Math.max(1000,n.resting) ? target : null;
}
export function splitMacros(kcal, percents) {
  if (!Number.isFinite(kcal) || kcal<1 || kcal>50000 || !Array.isArray(percents) || percents.length!==3 ||
    !percents.every(p=>Number.isFinite(p) && p>=0.01) || Math.abs(percents.reduce((a,b)=>a+b,0)-100)>1e-6) return null;
  const grams=percents.map((p,i)=>Math.round(kcal*p/(i===2?9:4)/10)/10);
  return grams.every(g=>g>=1 && g<=5000) ? grams : null;
}
