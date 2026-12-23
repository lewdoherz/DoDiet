// One-time import from USDA FoodData Central, SR Legacy (April 2018).
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const { SRLegacyFoods } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const rows = SRLegacyFoods.map(food => {
  const nutrients = [1008, 1003, 1005, 1004].map(id =>
    food.foodNutrients.find(n => n.nutrient.id === id)?.amount);
  if (!nutrients.every(Number.isFinite)) throw new Error('Missing nutrient for ' + food.fdcId);
  const units = food.foodPortions
    .filter(p => p.gramWeight > 0 && p.amount > 0 && p.modifier)
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
    .map(p => [p.modifier.trim(), +(p.gramWeight / p.amount).toFixed(4)]);
  return [food.fdcId, food.description.replace(/ \(includes foods for USDA's Food Distribution Program\)/i, ''), ...nutrients, units];
});
writeFileSync(new URL('../lib/foods.json.gz', import.meta.url), gzipSync(JSON.stringify(rows), { level: 9 }));
console.log('Imported', rows.length, 'foods');
