import {microKeys,nutrients,portion,sum} from './shared.js';

export const keys=[...nutrients,...microKeys];
export const initialMeals=['Breakfast','Lunch','Dinner','Snacks'];
export const defaults={
  groups:initialMeals.map(id=>({id,name:id})),
  highlights:['iron','calcium','potassium','c'],
  scoreKeys:['protein','fiber','iron','calcium','potassium','c','sodium']
};
export const mealName=(groups,id)=>groups.find(g=>g.id===id)?.name??id;
export const value=(data,key)=>nutrients.includes(key)?data[key]:data.micros?.[key];
export const partial=(data,count,key)=>!!data.partial?.[key] || (!nutrients.includes(key) && (data.reported[key]??0)<count);
export const intake=(entries,source)=>entries.filter(e=>source==='all' || !!e.food.supplement===(source==='supplements'));
export const bounds=(target,k)=>({min:value(target,k),max:target.maxima?.[k]});
export function score(totals,count,target,selected) {
  const rows=[];
  for(const key of selected) {
    const {min,max}=bounds(target,key);
    if(!min && max==null) continue;
    const n=value(totals,key);
    const known=count>0 && n!=null && !partial(totals,count,key);
    const fraction=!known?null:max!=null && n>max?max/n:min?Math.min(n/min,1):1;
    rows.push({key,fraction});
  }
  const known=rows.filter(r=>r.fraction!=null);
  return {rows,coverage:known.length,percent:known.length?100*known.reduce((n,r)=>n+r.fraction,0)/known.length:null};
}
export function ratios(data,count) {
  return [['potassium','sodium'],['omega3','omega6'],['calcium','magnesium'],['copper','zinc']].map(([a,b])=>{
    const x=value(data,a),y=value(data,b);
    return {a,b,result:count && x!=null && y>0?x/y:null,partial:partial(data,count,a)||partial(data,count,b)};
  });
}
export function gaps(days) {
  const rows=[];
  for(const key of keys.slice(1)) {
    let eligible=0,known=0,low=0,high=0;
    for(const day of days) {
      if(!day.details.complete || !day.count) continue;
      const {min,max}=bounds(day.targets,key);
      if(!min && max==null) continue;
      eligible++;
      const n=value(day,key);
      if(n==null || partial(day,day.count,key)) continue;
      known++;
      if(min && n+1e-9<min) low++;
      if(max!=null && n>max+1e-9) high++;
    }
    if(eligible) rows.push({key,eligible,known,low,high});
  }
  return rows.sort((a,b)=>b.low+b.high-a.low-a.high);
}
export function defaultPortion(food) {
  const unit=food.revision && food.units.length>1?1:0;
  return food.last??{unit,amount:unit || food.recipe ? 1 : 100};
}
export function scaledIngredients(entry) {
  const {food}=entry,scale=portion(food,entry.amount,entry.unit).grams/food.base;
  return food.ingredients?.map(({food,unit,amount},index)=>{
    const n=amount*scale;
    if(n<.001 && unit) return {food,unit:0,amount:n*food.units[unit][1],index};
    return {food,unit,amount:n,index};
  });
}

// Rank only portions that fit the remaining energy budget, against the full day's
// targets. A single very high nutrient can't crowd out several moderate matches.
export function ideas(foods,entries,targets,budget,priorities=[]) {
  const totals=sum(entries),limit=Math.min(budget,targets.kcal-totals.kcal);
  if(!(limit>0)) return [];
  const needs=keys.slice(1).filter(k=>k!=='sodium' && (!entries.length||!partial(totals,entries.length,k))
    && value(targets,k)>(value(totals,k)??0));
  const caps=Object.entries(targets.maxima??{});
  const best=[];
  for(const food of foods) {
    if(food.supplement || food.kcal<=0) continue;
    const unit=food.revision && food.units.length>1?1:0;
    const sizes=food.revision||food.recipe?[.5,1,1.5,2]:[25,50,100,150,200];
    let choice;
    for(const amount of sizes) {
      const scale=amount*food.units[unit][1]/food.base,kcal=food.kcal*scale;
      if(kcal>limit+.000001 || amount*food.units[unit][1]>100000) break;
      if(caps.some(([k,cap])=>(value(totals,k)??0)+(value(food,k)??0)*scale>cap+.000001)) continue;
      const gains=[];
      for(const k of needs) {
        const add=value(food,k)*scale,goal=value(targets,k);
        if(!(add>0) || food.partial?.includes(k)) continue;
        const gain=Math.min(.5,add/goal,1-(value(totals,k)??0)/goal);
        if(gain>.0001) gains.push({k,gain,add,priority:priorities.includes(k)});
      }
      if(!gains.length) continue;
      const uncertain=caps.some(([k])=>value(food,k)==null || food.partial?.includes(k) || (entries.length && partial(totals,entries.length,k)));
      const rank=gains.reduce((s,g)=>s+g.gain*(g.priority?2:1),0)/(1+kcal/limit)*(uncertain ? .65 : 1);
      if(!choice || rank>choice.rank) choice={food,amount,unit,kcal,rank,uncertain,gains:gains.sort((a,b)=>Number(b.priority)-Number(a.priority)||b.gain-a.gain)};
    }
    if(choice) best.push(choice);
  }
  return best.sort((a,b)=>b.rank-a.rank).slice(0,12);
}
