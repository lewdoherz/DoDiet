import {shift,validDay,sum} from './shared.js';

export function schedule(ui,editor,review) {
  const {$,modal,api,esc,icon,display,openModal,dateText,day,notify}=ui;
  const energy=r=>display(sum(r.items).kcal,'kcal');
  const label=r=>`<span class="plan-name"><b>${esc(r.name)}</b>
    <small>${r.meal?esc(ui.mealName(r.meal))+' · ':''}${r.items.length} item${r.items.length===1?'':'s'} · ${energy(r)}</small></span>`;
  async function calendar(date=day()) {
    openModal('Meal planner',`<div class="calendar"><div class="row">
      <button aria-label="Earlier week">${icon('chevron-left')}</button>
      <input aria-label="Plan date" type="date" min="1900-01-01" max="2199-12-31" value="${date}">
      <button aria-label="Later week">${icon('chevron-right')}</button></div>
      <div class="week-pick" aria-label="Planned meals"></div><div class="agenda">Loading…</div>
      <div class="plan-actions"><button data-new>${icon('plus',16)} Plan meal</button>
      <button data-saved>${icon('book-open',16)} Saved meals</button></div>
      <small>Planned meals stay out of totals until you log them. Review repeat meals separately in Diary.</small></div>`);
    const root=$('.calendar',modal),agenda=$('.agenda',root);
    const back=()=>calendar(date);
    const move=n=>{const next=shift(date,n);if(validDay(next))calendar(next);};
    $('input',root).onchange=e=>{if(validDay(e.target.value)) calendar(e.target.value);};
    $('[aria-label="Earlier week"]',root).onclick=()=>move(-7);
    $('[aria-label="Later week"]',root).onclick=()=>move(7);
    $('[data-new]',root).onclick=()=>editor(false,null,{kind:'planned',date,back,done:calendar});
    $('[data-saved]',root).onclick=()=>saved(date,back);
    try {
      const {from,to,items}=await api('calendar?day='+date);
      if(!root.isConnected) return;
      const picker=$('.week-pick',root);
      for(let key=from;key<=to;key=shift(key,1)) {
        const count=items.filter(r=>r.day===key).length;
        picker.insertAdjacentHTML('beforeend',`<button data-date="${key}" aria-pressed="${date===key}">
          <small>${dateText(key,{weekday:'short'})}</small><b>${+key.slice(-2)}</b>
          <span aria-label="${count} planned">${count||''}</span></button>`);
      }
      picker.querySelectorAll('button').forEach(b=>b.onclick=()=>calendar(b.dataset.date));
      const meals=ui.prefs().groups.map(g=>g.id);
      const rows=items.filter(r=>r.day===date).sort((a,b)=>meals.indexOf(a.meal)-meals.indexOf(b.meal));
      agenda.innerHTML=`<div class="row"><h3>${dateText(date,{weekday:'short',month:'short',day:'numeric'})}</h3>
        <small>${rows.length?display(rows.reduce((n,r)=>n+sum(r.items).kcal,0),'kcal')+' planned':'No plans'}</small></div>
        ${rows.map((r,i)=>`<div class="meal-option"><button data-review="${i}">${label(r)}${icon('chevron-right',16)}</button>
          <button data-edit-plan="${i}" aria-label="Edit plan ${esc(r.name)}">${icon('pencil',17)}</button></div>`).join('')||
          '<p>Add a meal for this day or start with a saved combination.</p>'}`;
      agenda.querySelectorAll('[data-edit-plan]').forEach(b=>b.onclick=()=>editor(false,rows[b.dataset.editPlan],{kind:'planned',date,back,done:calendar}));
      agenda.querySelectorAll('[data-review]').forEach(b=>b.onclick=async()=>{
        try {
          const diary=await api('diary?day='+date);
          if(root.isConnected) review(rows[b.dataset.review],diary,true,back);
        } catch(e){notify(e.message);}
      });
    } catch(e){agenda.textContent=e.message;}
  }
  async function saved(date=day(),back) {
    openModal('Saved meals',`<div class="calendar"><p>Save combinations you often eat together. Choose one to review its portions and schedule it.</p>
      <button class="primary wide">${icon('plus',17)} New combination</button>
      <div class="agenda">Loading…</div></div>`,back);
    const root=$('.calendar',modal),agenda=$('.agenda',root);
    const again=()=>saved(date,back);
    const edit=model=>editor(false,model,{kind:'combos',back:again,done:again});
    $('.primary',root).onclick=()=>edit(null);
    try {
      const rows=await api('combos');
      agenda.innerHTML=rows.map((r,i)=>`<div class="meal-option"><button data-use-combo="${i}">${label(r)} Plan</button>
        <button data-edit-combo="${i}" aria-label="Edit combination ${esc(r.name)}">${icon('pencil',17)}</button></div>`).join('')||
          '<p>Your saved meals will appear here.</p>';
      agenda.querySelectorAll('[data-edit-combo]').forEach(b=>b.onclick=()=>edit(rows[b.dataset.editCombo]));
      agenda.querySelectorAll('[data-use-combo]').forEach(b=>b.onclick=()=>{
        const combo=rows[b.dataset.useCombo];
        editor(false,null,{kind:'planned',date,name:combo.name,items:combo.items.map((r,keep)=>({...r,keep})),
          combo,back:again,done:calendar});
      });
    } catch(e){agenda.textContent=e.message;}
  }
  return {calendar,saved};
}
