import {estimate,plannedEnergy,splitMacros} from './shared.js';

export const energyMetrics={
  tracked:['Tracker activity','kcal'],replaced:['Replaced estimate','kcal'],spent:['Estimated expenditure','kcal'],balance:['Intake minus expenditure','kcal'],
  baseline:['Estimated baseline','kcal'],resting:['Resting energy','kcal'],usual:['Usual activity','kcal'],
  extra:['Extra activity','kcal'],included:['Included activity','kcal'],credit:['Exercise credit','kcal'],
  budget:['Energy target','kcal'],remaining:['Target minus intake','kcal'],
  projected:['Goal Rate path','kg'],smoothed:['Weight · 7-day mean','kg'],fastHours:['Completed fasts','h']
};

export function profileEnergy(profile) {
  const n=profile && estimate(profile);
  return n?.resting>0?{baseline:n.kcal,resting:n.resting,factor:n.factor}:null;
}
export function projection(plan,day) {
  if(!plan || day<plan.start || (plan.date && day>plan.date)) return null;
  if(!plan.rate) return plan.current;
  if(day===plan.date) return plan.goal;
  const value=plan.current+plan.rate*(Date.parse(day)-Date.parse(plan.start))/604800000;
  return plan.rate<0 ? Math.max(plan.goal,value) : Math.min(plan.goal,value);
}
export function rescale(base,kcal) {
  const g=base.ratios && splitMacros(kcal,base.ratios);
  if(base.ratios&&!g) return null;
  return {...base,kcal,...(g?{protein:g[0],carbs:g[1],fat:g[2]}:{})};
}

// A profile snapshot is date-effective. A new Goal Rate carries its own baseline.
// Old plans still have a total, but no breakdown can be inferred from that alone.
export function energyDay(day,target,special,policy,activity,fasts,intake,tracked=null) {
  const plan=target.plan;
  const usePlan=plan && (!policy.from || plan.start>policy.from);
  const fallback=!policy.from && target.adaptive;
  const snapshot=usePlan ? (target.planEnergy??{baseline:plan.baseline}) : fallback?fallback.snapshot:policy.snapshot;
  const source=usePlan?'Goal Rate':snapshot?'Saved profile':null;
  const {resting=null,baseline=null,factor=null}=snapshot||{};
  const from=usePlan?plan.start:fallback?fallback.day:policy.from??null;
  const percent=policy.percent??0;
  const sum=flag=>activity.filter(a=>a.extra===flag).reduce((n,a)=>n+a.kcal,0);
  const extra=sum(true),included=sum(false);
  // A measured interval replaces the corresponding usual activity. It never stacks
  // with workouts, step estimates, exercise imports or the all-in maintenance budget.
  const mode=target.adaptive?'adaptive':policy.mode??'fixed';
  const use=mode==='tracker'&&tracked!=null&&baseline!=null&&resting!=null;
  const replaced=use?(baseline-resting)*tracked.coverage:null;
  const delta=use?tracked.kcal-replaced:extra;
  const spent=baseline==null?null:Math.round((baseline+delta)*1000)/1000;
  let reason=special.mode!=='auto'?'Date override':target.schedule?'Scheduled day':
    target.adaptive?'All-in maintenance':!percent?'Credit off':!(delta>0)?'No extra activity':null;
  const candidate=Math.round(Math.max(0,delta)*percent/100);
  let targets=target;
  if(!reason && candidate) {
    const adjusted=target.kcal+candidate<=50000 && rescale(target,target.kcal+candidate);
    if(adjusted) targets={...adjusted,exerciseCredit:candidate};
    else reason='Outside target or macro limits';
  }
  const energy={source,from,factor,baseline,resting,usual:resting==null?null:baseline-resting,
    spent,mode,tracked:tracked?.kcal??null,coverage:tracked?.coverage??null,replaced,extra:activity.length?extra:null,included:activity.length?included:null,percent,
    credit:targets.exerciseCredit??0,reason,budget:targets.kcal,
    remaining:intake==null?null:targets.kcal-intake,balance:spent==null||intake==null?null:intake-spent,
    projected:projection(plan,day),fastHours:fasts.length?fasts.reduce((n,f)=>n+f.end-f.start,0)/3600000:null};
  return {targets,energy};
}

const mean=values=>values.reduce((a,b)=>a+b,0)/values.length;
// Fit only observed dates. The alternate slope is a sensitivity check, not a confidence interval.
export function adaptiveEstimate(days,profile) {
  const n=profile && estimate(profile);
  const result={from:days[0]?.day,to:days.at(-1)?.day,profile:n?.kcal??null,
    complete:days.filter(d=>d.count && d.kcal>0 && d.hasFood!==false && d.details.complete).length,weeks:[]};
  const samples=days.flatMap((d,x)=>d.details.weight==null?[]:[{x,y:d.details.weight}]);
  const weeks=Array.from({length:4},(_,i)=>samples.filter(p=>Math.floor(p.x/7)===i));
  result.weeks=weeks.map(w=>w.length);
  const fail=error=>({...result,error});
  if(days.length!==28 || result.complete!==28 || weeks.some(w=>w.length<3))
    return fail('Use 28 consecutive complete days with food calories and at least three weigh-ins in each seven-day block.');
  const center=w=>({x:mean(w.map(p=>p.x)),y:mean(w.map(p=>p.y))});
  const {x,y}=center(samples),a=center(weeks[0]),b=center(weeks[3]);
  const slope=samples.reduce((s,p)=>s+(p.x-x)*(p.y-y),0)/samples.reduce((s,p)=>s+(p.x-x)**2,0);
  const intake=mean(days.map(d=>d.kcal)),kcal=Math.round(intake-7700*slope);
  const alternate=Math.round(intake-7700*(b.y-a.y)/(b.x-a.x));
  Object.assign(result,{intake,slope,alternate,kcal});
  if(!n || profile.age<20 || Math.min(n.kg,...samples.map(p=>p.y))/(n.cm/100)**2<18.5)
    return fail('Review needs a saved adult profile aged 20–78 and weights within the planning limits.');
  if(kcal<1500 || plannedEnergy(n,kcal-n.kcal)==null || Math.abs(kcal-alternate)>200 ||
      samples.some(p=>Math.abs(p.y-y-(p.x-x)*slope)>y*.05) ||
      Math.abs(slope*7)>Math.min(.907185,y*.01))
    return fail('Estimate outside review limits. Check the log for gaps or large fluctuations. No target suggested.');
  return result;
}
