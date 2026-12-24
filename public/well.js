import {micro,labels,groups,portion,validDay,shift} from './shared.js';
import {score,partial,value} from './nutrition.js';

// All values are observations. Bounds below are storage or scale constraints.
const specs={
  Sleep:[['sleep','Sleep duration','h','sleep'],['quality','Sleep quality','/5','rating']],
  Wellbeing:[['energyLevel','Energy level'],['mood','Mood'],['hunger','Hunger'],['stress','Stress'],['soreness','Soreness'],['gut','Digestive discomfort']],
  Vitals:[['pressure','Blood pressure','mmHg','pressure'],['pulse','Resting heart rate','bpm'],['hrv','HRV','ms'],['steps','Steps','steps','count'],['temperature','Temperature','°C'],['glucose','Blood glucose','mmol/L'],['ketones','Blood ketones','mmol/L']],
  Measurements:[['scaleWeight','Scale reading','kg'],['fatReading','Body fat reading','%'],['neck','Neck','cm'],['calf','Calf','cm'],['forearm','Forearm','cm'],['shoulder','Shoulders','cm'],['abdomen','Abdomen','cm']],
  Labs:[['ldl','LDL cholesterol','mmol/L'],['hdl','HDL cholesterol','mmol/L'],['totalChol','Total cholesterol','mmol/L'],['triglycerides','Triglycerides','mmol/L'],['a1c','HbA1c','%']]
};
export const presets=Object.entries(specs).flatMap(([category,list])=>list.map(([id,name,unit='/5',type=category==='Wellbeing'?'rating':'number'])=>
  ({id,name,unit,type,category,frequency:category==='Labs'?'occasional':category==='Measurements'?'weekly':'daily'})));
export const pairs=[['potassium','sodium'],['omega3','omega6'],['calcium','magnesium'],['copper','zinc']];
export const settingsDefault={custom:[],pairs,priorities:[],alerts:[],quiet:['22:00','07:00'],fast:['20:00','08:00'],notifications:false};
export const scoreSets={Vitamins:groups.Vitamins,Minerals:groups.Minerals,Electrolytes:['sodium','potassium','calcium','magnesium']};
export const allTypes=s=>[...presets,...s.custom];
export const chartKey=k=>'bio_'+k;
export const ratioKey=([a,b])=>'ratio_'+a+'_'+b;
export function extraMetrics(settings) {
  const result={hc_steps:['Tracker steps','steps'],hc_distance:['Tracker distance','km'],hc_sleep:['Tracker sleep','h'],
    hc_pressure:['Tracker systolic','mmHg'],hc_diastolic:['Tracker diastolic','mmHg'],hc_pulse:['Tracker resting heart rate','bpm'],
    hc_heart:['Tracker heart rate','bpm'],hc_exercise:['Tracker workouts','min'],hc_hrv:['Tracker HRV','ms'],hc_oxygen:['Oxygen saturation','%'],
    hc_glucose:['Tracker glucose','mmol/L'],hc_temperature:['Tracker temperature','°C'],hc_respiration:['Respiratory rate','breaths/min'],
    hc_weight:['Tracker mean weight','kg'],hc_fat:['Tracker mean body fat','%'],hc_active:['Tracker active energy','kcal'],bio_diastolic:['Diastolic','mmHg']};
  for(const d of allTypes(settings)) result[chartKey(d.id)]=[d.type==='pressure'?'Systolic':d.name,d.unit];
  for(const name of [...Object.keys(scoreSets),'Personal'])result['score_'+name]=[name+' score','%'];
  for(const pair of settings.pairs) result[ratioKey(pair)]=[pair.map(k=>labels[k]).join(' / '),'ratio'];
  return result;
}
export const clockOK=s=>typeof s==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const minute = time=>Number(time.slice(0,2))*60+Number(time.slice(3));
export function duration(day,time,bedDate,bedTime) {
  if(!validDay(day)||!validDay(bedDate)||!clockOK(time)||!clockOK(bedTime))return null;
  const n=(Date.parse(day)-Date.parse(bedDate))/60000+minute(time)-minute(bedTime);
  return n>0 && n<=1440?n/60:null;
}
export function dailyMeasures(records,settings) {
  const map=new Map(),types=new Map(allTypes(settings).map(t=>[t.id,t]));
  const push=(k,v)=>{if(!map.has(k))map.set(k,[]);map.get(k).push(v);};
  for(const r of records) {
    push(r.metric,r.value);
    if(r.metric==='pressure')push('diastolic',r.extra.diastolic);
    if(r.metric==='sleep'&&r.extra.quality)push('quality',r.extra.quality);
  }
  const totals={};
  for(const [k,values] of map) {
    const n=values.reduce((a,b)=>a+b,0);
    totals[chartKey(k)]=['count','sleep'].includes(types.get(k)?.type)?n:n/values.length;
  }
  return totals;
}
export function massRatio(day,[a,b]) {
  const units={g:1e6,mg:1000,'µg':1};
  const x=value(day,a),y=value(day,b);
  if(x==null||!(y>0)||!day.count||partial(day,day.count,a)||partial(day,day.count,b))return null;
  return x*units[micro[a][1]]/(y*units[micro[b][1]]);
}
export function nutritionSeries(day,settings,selected) {
  const more={},coverage={};
  for(const [name,list] of Object.entries({...scoreSets,Personal:selected})) {
    const s=score(day,day.count,day.targets,list);
    more['score_'+name]=s.percent;
    coverage['score_'+name]=[s.coverage,s.rows.length];
  }
  for(const pair of settings.pairs)more[ratioKey(pair)]=massRatio(day,pair);
  return {more,coverage};
}

// Health Canada DRI reference tables. Adults only. RDA except potassium (AI).
// Age refers to the saved profile, not an inferred birth date. No UL or DFE conversion.
export function reference(profile,stage='adult') {
  if(!profile)return;
  const {age,sex}=profile;
  if(!Number.isInteger(age)||age<19||!['male','female'].includes(sex)||
    !['adult','pregnancy','lactation'].includes(stage)||stage!=='adult'&&(sex!=='female'||age>50))return;
  const m=sex==='male',p=stage==='pregnancy',l=stage==='lactation';
  const pick=(male,female,preg,nursing)=>p?preg:l?nursing:m?male:female;
  return {
    a:pick(900,700,770,1300),b1:pick(1.2,1.1,1.4,1.4),b2:pick(1.3,1.1,1.4,1.6),
    b6:pick(age>50?1.7:1.3,age>50?1.5:1.3,1.9,2),b12:pick(2.4,2.4,2.6,2.8),
    c:pick(90,75,85,120),d:age>70?20:15,calcium:age>70||(!m&&age>50)?1200:1000,
    iron:pick(8,age>50?8:18,27,9),magnesium:pick(400,310,350,310)+(age>30?(m?20:10):0),
    copper:pick(.9,.9,1,1.3),iodine:pick(150,150,220,290),phosphorus:700,
    selenium:pick(55,55,60,70),zinc:pick(11,8,11,12),potassium:pick(3400,2600,2900,2800)
  };
}
export function density(foods,key,basis) {
  const rows=[];
  for(const food of foods) {
    if(food.supplement||food.partial?.includes(key)||value(food,key)==null)continue;
    const weight=!food.measure||food.measure==='g';
    let unit=0,amount;
    if(basis==='mass') {
      if(!weight)continue;
      amount=100;
    } else if(basis==='energy') {
      if(!food.kcal)continue;
      amount=100*food.base/food.kcal;
    } else {
      if(food.recipe)unit=food.yieldG?1:0;
      else if(food.revision)unit=1;
      else if(!food.units[1]||food.units[1][0]==='oz')continue;
      else unit=1;
      amount=1;
    }
    if(amount<.001||amount*food.units[unit][1]>100000)continue;
    const n=portion(food,amount,unit);
    rows.push({food,amount,unit,n:value(n,key),kcal:n.kcal});
  }
  return rows.sort((a,b)=>b.n-a.n).slice(0,25);
}
export function regression(rows) {
  const pts=rows.filter(([x,y])=>Number.isFinite(x)&&Number.isFinite(y)),n=pts.length;
  if(!n)return {n,r:null,slope:null};
  const mean=i=>pts.reduce((s,p)=>s+p[i],0)/n,mx=mean(0),my=mean(1);
  let xx=0,xy=0,yy=0;
  for(const [x,y] of pts){xx+=(x-mx)**2;xy+=(x-mx)*(y-my);yy+=(y-my)**2;}
  const slope=n>1&&xx?xy/xx:null;
  return {n,slope,intercept:slope==null?null:my-slope*mx,r:n>=3&&xx&&yy?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):null};
}
export const alertNames={meal:'Missing meal',water:'Hydration',supplement:'Supplement',weight:'Weight',measure:'Measurement',finish:'Day completion',review:'Weekly review',start:'Fast starts',end:'Fast ends'};
export function reminders(s,data,now,records=[]) {
  const [a,b]=s.quiet;
  if(a<b?now>=a&&now<b:a>b&&(now>=a||now<b)) return [];
  return s.alerts.filter(r=>{
    const at=r.kind==='start'?s.fast[0]:r.kind==='end'?s.fast[1]:r.time;
    const week=new Date(data.day+'T12:00Z').getUTCDay();
    if(now<at || (r.kind==='review' && week!==r.weekday))return false;
    const details=data.journal.details;
    switch(r.kind) {
      case 'meal':return !data.entries.some(e=>e.meal===r.meal&&!e.food.supplement);
      case 'water':return !(details.water>=r.amount);
      case 'weight':return details.weight==null&&!records.some(e=>e.metric==='scaleWeight');
      case 'measure':return !records.some(e=>e.metric===r.metric||r.metric==='quality'&&e.extra?.quality);
      case 'supplement':return !data.entries.some(e=>e.food.supplement);
      case 'finish':return !details.complete;
      case 'review':return true;
      case 'start':return !data.fasting && (s.fast[0]>s.fast[1]||now<s.fast[1]);
      case 'end':return data.fasting && (s.fast[1]>s.fast[0]||now<s.fast[0]);
    }
  });
}
