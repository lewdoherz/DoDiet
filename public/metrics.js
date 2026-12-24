import {estimate, shift, validDay, lb, inch, nutrients, micro, labels} from './shared.js';

import {energyMetrics} from './balance.js';

// The rate is an unsigned magnitude in the selected units. Only the goal determines direction.
// These are product guardrails for a static planning shortcut, not clinical thresholds.
export function ratePlan(p) {
  const n=estimate(p);
  if(!n || p.age<20) return {error:'Goal Rate needs an adult profile aged 20–78.'};
  if(!validDay(p.start) || p.goal==null) return {error:'Choose a start date and a goal weight.'};
  if(!Number.isFinite(p.rate) || p.rate<0 || p.adjustment) return {error:'Enter a positive weekly amount or zero. Use only one energy plan.'};
  const goal=p.goal*(p.units==='metric'?1:lb), distance=goal-n.kg;
  const speed=p.rate*(p.units==='metric'?1:lb);
  const reached=Math.abs(distance)<0.00001;
  if(Math.min(goal,n.kg)/(n.cm/100)**2<18.5)
    return {error:'This shortcut is unavailable at a current or goal BMI below 18.5. Ask a clinician for guidance.'};
  if(speed>Math.min(2*lb,n.kg/100)+1e-6)
    return {error:'Choose a slower rate. Limit per week is the smaller of 2 lb and 1% of current weight.'};
  const direction=reached || !speed ? 0 : Math.sign(distance);
  const adjustment=direction*Math.round(speed*7700/7);
  const target=n.kcal+adjustment;
  if(direction && !adjustment) return {error:'Rate is too small to estimate. Choose zero for maintenance.'};
  if(Math.abs(adjustment)>n.kcal*.35 || target<Math.max(1500,n.resting))
    return {error:'Outside preview limits. Try a smaller change or discuss your plan with a clinician.'};
  const duration=direction?Math.ceil(Math.abs(distance)*7/speed-1e-6):0;
  if(duration>36525 || !validDay(shift(p.start,duration))) return {error:'Forecast exceeds the supported calendar.'};
  return {baseline:n.kcal,adjustment,target,start:p.start,current:n.kg,goal,
    rate:direction*speed,reached,date:direction?shift(p.start,duration):null,
    review:Math.abs(adjustment)>500 || Math.abs(adjustment)>n.kcal*.2};
}

export const body={weight:['Weight','kg',1,500],bodyFat:['Body fat','%',0,100],
  waist:['Waist','cm',1,400],hips:['Hips','cm',1,400],chest:['Chest','cm',1,400],
  arm:['Upper arm','cm',1,200],thigh:['Thigh','cm',1,200]};
export const fluidOz=29.5735295625;
export const health={...body,water:['Water','ml',0,30000]};
export const nutrition=[...nutrients,...Object.keys(micro)];
export const metrics={...Object.fromEntries(nutrients.map(k=>[k,[labels[k],k==='kcal'?'kcal':'g']])),...health,...energyMetrics,...micro};
export const panels={wellbeing:'Wellbeing',scores:'Nutrition scores',energy:'Energy history',balance:'Energy balance',projection:'Weight & projection',goal:'Weight goal',compare:'Weight & calories',macros:'Macronutrients',
  water:'Water',body:'Measurements',gaps:'Nutrient goals'};
export const defaults={panels:Object.keys(panels),charts:[],completeOnly:false};
export const daysBetween=(start,end)=>Math.round((Date.parse(end)-Date.parse(start))/86400000);
export function unitFor(key,imperial) {
  const [name,unit]=metrics[key];
  const [label,scale]=imperial && ({kg:['lb',lb],cm:['in',inch],ml:['fl oz',fluidOz]})[unit] || [unit,1];
  return {name,unit:label,scale};
}
export function period(day,mode) {
  if(mode==='year') return [day.slice(0,4)+'-01-01',day.slice(0,4)+'-12-31'];
  if(mode==='month') {
    const start=day.slice(0,8)+'01';
    return [start,shift(shift(start,32).slice(0,8)+'01',-1)];
  }
  if(mode==='week') {
    const start=shift(day,-((new Date(day+'T12:00Z').getUTCDay()+6)%7));
    return [start,shift(start,6)];
  }
  return [shift(day,1-Number(mode)),day];
}
export function reading(d,k,only=false) {
  if(d.more && Object.hasOwn(d.more,k))return d.more[k];
  if(Object.hasOwn(energyMetrics,k)) return d.energy?.[only&&k==='smoothed'?'completeMean':k]??null;
  if(Object.hasOwn(health,k)) return d.details[k]??null;
  if(!d.count) return null;
  return micro[k]?d.micros[k]??null:d[k];
}
export const incomplete=(d,k)=>!!micro[k] && d.micros[k]!=null && (d.reported[k]<d.count || !!d.partial?.[k]);
export const targetFor=(d,k)=>micro[k]?d.targets.micros[k]??null:d.targets[k]??null;

// A partial label is a lower bound. Count it separately and leave it out of means and gaps.
export function stats(days,k,completeOnly=false) {
  let total=0,count=0,partial=0,below=0,goals=0,gap=0,eligible=0,targetTotal=0,matched=0;
  for(const d of days) {
    if(completeOnly && !d.details.complete) continue;
    eligible++;
    const value=reading(d,k,completeOnly);
    if(value==null) continue;
    if(incomplete(d,k)) {partial++;continue;}
    count++;total+=value;
    const target=targetFor(d,k);
    if(target!=null) {
      goals++;targetTotal+=target;matched+=value;
      if(value<target) {below++;gap+=target-value;}
    }
  }
  return {count,partial,eligible,mean:count?total/count:null,below,goals,
    gap:below?gap/below:0,percent:goals?100*matched/targetTotal:null};
}
export function series(days,k,window,completeOnly) {
  const values=days.map(d=>completeOnly && !d.details.complete ? null : reading(d,k,completeOnly));
  if(window===1 || ['projected','smoothed'].includes(k)) return values;
  // Trailing calendar windows within this range, anchored only at a fully reported observation.
  return values.map((v,i)=>v==null || incomplete(days[i],k)?null:
    stats(days.slice(Math.max(0,i-window+1),i+1),k,completeOnly).mean);
}
