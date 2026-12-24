import {microKeys, labels, portion} from './shared.js';

const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const types={base:'Base',training:'Training',rest:'Rest'};
const options=(modes,selected)=>Object.entries(modes).map(([k,label])=>
  `<option value="${k}" ${selected===k?'selected':''}>${label}</option>`).join('');

export function gaps({entries,totals,targets}) {
  const goals={protein:targets.protein,carbs:targets.carbs,fat:targets.fat,...targets.micros};
  return Object.entries(goals).flatMap(([key,goal])=>{
    if(key==='sodium'||totals.partial?.[key]||
        (microKeys.includes(key)&&entries.length && totals.reported[key]!==entries.length)) return [];
    const remaining=goal-(totals.micros[key]??totals[key]??0);
    return remaining>0?[{key,remaining}]:[];
  });
}
export function matches(foods,{key,remaining}) {
  return foods.filter(food=>!food.supplement&&!food.partial?.includes(key)).flatMap(food=>{
    const unit=food.revision?food.units.length===1?0:1:0;
    const amount=food.revision?1:100;
    const n=portion(food,amount,unit);
    const value=n.micros[key]??n[key];
    return value>0?[{food,value,amount,unit,kcal:n.kcal,score:Math.abs(Math.log(value/remaining))}]:[];
  }).sort((a,b)=>a.score-b.score).slice(0,8);
}
export function goalTools({$,modal,api,esc,fmt,display,errorArea,openModal,submitForm,
  dateText,day,render,notify,defaultMeal,logForm,portionText}) {
  async function suggestions(data) {
    const available=gaps(data);
    openModal('Food ideas',`<div class="ideas"><p>Compare a portion with the remaining amount of a goal you set. Only goals with complete logged coverage are shown. Sodium and supplements are excluded.</p>
      ${available.length?`<label>Remaining on this day<select name="nutrient">${available.map(({key,remaining},i)=>
        `<option value="${i}">${labels[key]} · ${esc(display(remaining,key))}</option>`).join('')}</select></label>
        <small>${dateText(data.day)} · Closest amounts among common and saved foods. Check the portion and label before logging.</small>
        <div role="status" class="rule-list">Loading…</div>`:'<p>No remaining goals with complete data. Review your diary or set a goal in Targets.</p>'}</div>`);
    if(!available.length) return;
    const list=$('.ideas .rule-list',modal),select=$('.ideas select',modal);
    try {
      const groups=await Promise.all(['all','custom','recipes','favorites'].map(filter=>api('foods?filter='+filter)));
      const foods=[...new Map(groups.flat().map(food=>[food.id,food])).values()];
      select.onchange=()=>{
        const {key,remaining}=available[+select.value],items=matches(foods,{key,remaining});
        list.innerHTML=items.map((item,i)=>`<button data-choice="${i}">
          <span class="plan-name"><b>${esc(item.food.name)}</b><small>${esc(portionText(item))} · ${fmt(item.kcal)} kcal</small></span>
          <strong>${esc(display(item.value,key))}</strong></button>`).join('')||'<p>No matching foods with a reported amount. Try another goal.</p>';
        list.querySelectorAll('button').forEach(b=>b.onclick=()=>logForm(items[b.dataset.choice].food,defaultMeal(),null,()=>suggestions(data)));
      };
      select.onchange();
    } catch(e){list.textContent=e.message;}
  }
  function edit({targets,revision,cycle,special}) {
    const date=day(),index=new Date(date+'T12:00Z').getUTCDay();
    const energy=(name,n)=>`<input type="number" inputmode="numeric" name="${name}" placeholder="kcal" min="1000" max="20000" value="${n??''}">`;
    openModal('Target schedule',`<form class="cycle">
      <p>Base · ${fmt(targets.kcal)} kcal. Set absolute daily calories for training and rest days. Ratios follow calories. Fixed grams and other goals stay unchanged.</p>
      <div class="fields"><label>Training (kcal)${energy('training',cycle.training)}</label><label>Rest (kcal)${energy('rest',cycle.rest)}</label></div>
      <div><h3>Week from ${dateText(date)}</h3>
      <small>Changes apply from this date until the next saved schedule.</small></div>
      <div class="week-grid">${[1,2,3,4,5,6,0].map(i=>`<label>${days[i]}<select name="day${i}">${options(types,cycle.week[i])}</select></label>`).join('')}</div>
      <label>${dateText(date,{dateStyle:'full'})} only<select name="mode">
        ${options({auto:'Follow week',...types,custom:'Custom calories'},special.mode)}</select></label>
      <label data-value>One-day target (kcal)${energy('kcal',special.kcal)}</label>
      <div class="energy-preview" role="status"></div>
      <small>One-day choices take priority. A missing day type falls back to Base. These values replace the base calories for those dates, including any Goal Rate adjustment.</small>
      ${errorArea}<button class="primary">Save schedule</button></form>`);
    const form=$('.cycle',modal),f=form.elements;
    const n=key=>f[key].value===''?null:Number(f[key].value);
    form.oninput=()=>{
      const type={custom:'One-day target',training:'Training',base:'Base',rest:'Rest'};
      const mode=f.mode.value==='auto'?f['day'+index].value:f.mode.value;
      const custom=mode==='custom';
      $('[data-value]',form).hidden=f.kcal.disabled=!custom;
      f.kcal.required=custom;
      const value=mode==='base'?targets.kcal:n(custom?'kcal':mode);
      $('[role=status]',form).textContent=dateText(date)+' · '+type[mode]+' · '+(value?fmt(value)+' kcal':'Set calories');
    };
    form.oninput();
    submitForm(form,async()=>{
      await api('cycle','PUT',{day:date,revision,cycle:{training:n('training'),rest:n('rest'),week:days.map((_,i)=>f['day'+i].value)},
        special:{mode:f.mode.value,kcal:f.mode.value==='custom'?n('kcal'):null}});
      modal.close();await render();notify('Schedule saved');
    });
  }
  return {edit,suggestions};
}
