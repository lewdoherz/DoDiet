export const meals = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
export const nutrients = ['kcal', 'protein', 'carbs', 'fat'];
export const labels = { kcal: 'Calories', protein: 'Protein', carbs: 'Carbs', fat: 'Fat' };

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
  const values = { grams };
  for (const key of nutrients) values[key] = food[key] * grams / food.base;
  return values;
}
export function sum(entries) {
  const values = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const entry of entries) {
    const part = portion(entry.food, entry.amount, entry.unit);
    for (const key of nutrients) values[key] += part[key];
  }
  return values;
}
