import { nutrients, labels, shift, validDay, sum, portion, recipeFood } from './shared.js';

import {importer} from './recipe-import.js';
import {schedule} from './calendar.js';

const week = [[1,'Mon'],[2,'Tue'],[3,'Wed'],[4,'Thu'],[5,'Fri'],[6,'Sat'],[0,'Sun']];
const weekdays = days => days.length===7 ? 'Every day' : week.filter(([n])=>days.includes(n)).map(([,s])=>s).join(', ');
const civilDate = day => new Date(day+'T12:00Z').getUTCDay();

export function planner(ui) {
  const {mealOptions,mealName}=ui;
  const { $, modal, esc, icon, fmt, display, dateText, today, errorArea, notify, showError, api, render,
    openModal, submitForm, confirmDelete, defaultMeal, portionText, microRows, logForm }=ui;
  const calendar=schedule(ui,editor,review);
  const startImport=importer(ui,editor);
  const recipeLabel = food => `Recipe · ${fmt(food.kcal/food.servings)} kcal per serving${food.yieldG ? ' · '+fmt(food.yieldG/food.servings,2)+' g':''}`;
  const nutrition = n => `<div class="nutrition">${nutrients.map(k=>
    `<div><small>${labels[k]}</small><b>${display(n[k],k)}</b></div>`).join('')}</div>`;
  const itemText = item => `<span class="plan-name"><b>${esc(item.food.name)}</b><small>${esc(portionText(item))} · ${display(portion(item.food,item.amount,item.unit).kcal,'kcal')}</small></span>`;
  const dateInput = (name,day,max='2199-12-31') => `<input type="date" name="${name}" required min="1900-01-01" max="${max}" value="${day}">`;
  const nextDay = day => validDay(shift(day,1)) ? shift(day,1) : day;
  function actions(foods) {
    return `<div class="plan-actions ${foods?'library-actions':''}">
      ${foods ? `<button data-recipe>${icon('recipe',18)} New recipe</button>` :
        `<button data-copy>${icon('copy',18)} Copy meal</button>`}
      ${foods?`<button data-import>${icon('arrow-right',18)} Import recipe</button>
        <button data-combos>${icon('book-open',18)} Saved meals</button>`:`<button data-calendar>${icon('calendar-days',18)} Meal plan</button>`}
      <button data-repeats>${icon('repeat',18)} Repeat meals</button>
    </div>`;
  }
  function dueRows(rules,meal,planned=false) {
    return rules.filter(r=>r.meal===meal).map(rule=>`<button class="due" data-${planned?'planned':'due'}="${rule.id}">
      ${icon(planned?'calendar-days':'repeat',18)}<span class="plan-name"><b>${esc(rule.name)}</b><small>${planned?'Planned':'Scheduled'} · ${display(sum(rule.items).kcal,'kcal')}</small></span>
      Review ${icon('chevron-right',16)}</button>`).join('');
  }
  function bind(root,data) {
    $('[data-repeats]',root).onclick=()=>repeats(data);
    if(data) {
      $('[data-calendar]',root).onclick=()=>calendar.calendar();
      root.querySelectorAll('[data-planned]').forEach(b=>b.onclick=()=>review(data.planned.find(r=>r.id===+b.dataset.planned),data,true));
      $('[data-copy]',root).onclick=()=>copyMeal(data.day);
      root.querySelectorAll('[data-due]').forEach(b=>b.onclick=()=>review(data.due.find(r=>r.id===+b.dataset.due),data));
    } else {
      $('[data-recipe]',root).onclick=()=>editor(true);
      $('[data-combos]',root).onclick=()=>calendar.saved();
      $('[data-import]',root).onclick=startImport;
    }
  }
  function review(rule,{day,entries},planned=false,back) {
    const overlap=rule.items.filter(item=>entries.some(e=>e.meal===rule.meal && e.food.id===item.food.id));
    openModal('Review meal',`<form class="review-plan">
      <div class="plan-name"><h3>${esc(rule.name)}</h3><small>${esc(mealName(rule.meal))} · ${dateText(day,{dateStyle:'medium'})}</small></div>
      <div class="plan-list">${rule.items.map(i=>`<div>${itemText(i)}</div>`).join('')}</div>
      ${nutrition(sum(rule.items))}
      ${overlap.length?`<p class="overlap">Already in ${esc(mealName(rule.meal).toLowerCase())} · ${overlap.map(i=>esc(i.food.name)).join(', ')}. Logging adds another portion.</p>`:''}
      <p>Nothing is logged until you confirm. Skipping affects only this date.</p>
      ${errorArea}<div class="actions"><button class="outline" type="button">Skip this date</button>
      <button class="primary">Log meal</button></div></form>`,back);
    const form=$('form',modal);
    let busy=false;
    async function decide(action) {
      if(busy) return;
      busy=true;
      const skip=$('.outline',form);
      skip.disabled=true;
      try {
        await api((planned?'planned/':'repeats/')+rule.id+'/decide','POST',{action,day,revision:rule.revision});
        if(form.isConnected) modal.close();
        if(back) {await render();await back();} else await render();
        notify(action==='log'?'Added to '+mealName(rule.meal):'Skipped for '+dateText(day));
      } finally {busy=false;skip.disabled=false;}
    }
    submitForm(form,()=>decide('log'));
    $('.outline',form).onclick=()=>decide('skip').catch(e=>showError(e,form));
  }
  async function repeats(data) {
    openModal('Repeat meals',`<div class="repeat-manager"><p>Choose which meals to review in your diary. Log or skip each one on its scheduled date.</p>
      <button class="primary wide">${icon('plus',18)} New repeat</button>
      ${data?.entries.length?`<button class="outline wide">${icon('book-open',18)} Start from this diary</button>`:''}
      <div class="rule-list" role="status">Loading…</div></div>`);
    const manager=$('.repeat-manager',modal);
    const back=()=>repeats(data);
    $('.primary',manager).onclick=()=>editor(false,null,{back});
    if($('.outline',manager)) $('.outline',manager).onclick=()=>pickExisting(data,back);
    const list=$('.rule-list',manager);
    try {
      const rules=await api('repeats');
      list.innerHTML=rules.map((r,i)=>`<button data-rule="${i}"><span class="plan-name"><b>${esc(r.name)}</b>
        <small>${r.active?'':'Paused · '}${esc(mealName(r.meal))} · ${weekdays(r.weekdays)}</small><small>From ${dateText(r.start,{dateStyle:'medium'})} · ${r.items.length} item${r.items.length===1?'':'s'}</small></span>${icon('pencil',17)}</button>`).join('') ||
        '<p>Your saved schedules will appear here.</p>';
      list.querySelectorAll('button').forEach(b=>b.onclick=()=>editor(false,rules[b.dataset.rule],{back}));
    } catch(e) {list.textContent=e.message;}
  }

  // Entries are always selected from one source day and meal. Only IDs and revisions
  // cross the wire when copying. The server rechecks and copies the exact snapshots.
  function selection(form,entries,copied=[],omitted=new Set()) {
    const list=$('.plan-list',form);
    list.innerHTML=entries.map((item,i)=>{
      const done=copied.includes(item.id);
      return `<label><input type="checkbox" name="pick" value="${i}" ${done?'disabled':omitted.has(item.id)?'':'checked'}>${itemText(item)}${done?'<small>Copied</small>':''}</label>`;
    }).join('') ||
      '<p>No entries in this meal. Try another meal or day.</p>';
    const chosen=()=>entries.filter((e,i)=>$('input[value="'+i+'"]',list).checked);
    function update() {
      const picked=chosen();
      $('.plan-total',form).textContent=`${picked.length} selected · ${display(sum(picked).kcal,'kcal')}`;
      $('.primary',form).disabled=!picked.length;
    }
    list.onchange=event=>{
      const el=event.target;
      const id=entries[el.value].id;
      if(el.checked) omitted.delete(id);
      else omitted.add(id);
      update();
    };
    update();
    return chosen;
  }
  function pickExisting(data,back) {
    const meal=data.entries[0].meal;
    openModal('Repeat from diary',`<form><label>Meal on ${dateText(data.day)}<select name="sourceMeal">${mealOptions(meal)}</select></label>
      <div class="plan-list"></div><b class="plan-total"></b>${errorArea}<button class="primary">Choose schedule</button></form>`,back);
    const form=$('form',modal), source=form.elements.sourceMeal;
    let chosen;
    source.onchange=()=>{chosen=selection(form,data.entries.filter(e=>e.meal===source.value));};
    source.onchange();
    submitForm(form,()=>{
      const items=chosen().map(({food,amount,unit,id,revision})=>({food,amount,unit,entryId:id,entryRevision:revision}));
      editor(false,null,{back:()=>pickExisting(data,back),meal:source.value,start:nextDay(data.day),items});
    });
  }
  function copyMeal(day) {
    if(day==='1900-01-01') return notify('Choose a later diary date.');
    const previous=shift(day,-1);
    openModal('Copy meal',`<form class="copy-plan">
      <div class="fields"><label>From date${dateInput('from',previous,previous)}</label>
      <label>From meal<select name="sourceMeal">${mealOptions(defaultMeal())}</select></label></div>
      <div class="plan-list"></div><b class="plan-total" aria-live="polite"></b>
      <div class="fields"><label>To date${dateInput('day',day)}</label>
      <label>To meal<select name="meal">${mealOptions(defaultMeal())}</select></label></div>
      <p>Copies the original portions and nutrition. Existing entries stay in place.</p>
      ${errorArea}<button class="primary" disabled>Copy selected</button></form>`);
    const form=$('form',modal), f=form.elements;
    let entries=[], copied=[], chosen=()=>[], sequence=0, edited=false;
    const omitted=new Set();
    function filter() {
      if(!edited) f.meal.value=f.sourceMeal.value;
      chosen=selection(form,entries.filter(e=>e.meal===f.sourceMeal.value),
        copied.filter(c=>c.meal===f.meal.value).map(c=>c.source),omitted);
    }
    f.meal.onchange=()=>{edited=true;filter();};
    f.sourceMeal.onchange=filter;
    f.day.onchange=()=>{
      if(validDay(f.day.value)) f.from.max=shift(f.day.value,-1);
      f.from.onchange();
    };
    f.from.onchange=async()=>{
      const seq=++sequence;
      entries=[];
      filter();
      const list=$('.plan-list',form);
      if(!validDay(f.from.value) || !validDay(f.day.value)) return;
      list.textContent='Loading…';
      try {
        const [source,history]=await Promise.all([api('diary?day='+f.from.value),api('copy?day='+f.day.value)]);
        if(seq!==sequence || !form.isConnected) return;
        entries=source.entries;
        copied=history;
        if(entries.length && !entries.some(e=>e.meal===f.sourceMeal.value)) f.sourceMeal.value=entries[0].meal;
        filter();
      } catch(e) {if(seq===sequence)list.textContent=e.message;}
    };
    f.from.onchange();
    submitForm(form,async fields=>{
      const items=chosen().map(e=>({entryId:e.id,entryRevision:e.revision}));
      const target=fields.get('day');
      await api('copy','POST',{from:fields.get('from'),sourceMeal:fields.get('sourceMeal'),day:target,meal:fields.get('meal'),items});
      modal.close();
      await ui.diary(target);
      notify('Copied to '+fields.get('meal').toLowerCase());
    });
  }

  async function editRecipe(food,meal,back) {
    const generation=$('.modal-body',modal);
    try {
      const recipe=await api('recipes/'+food.id.slice(1));
      if(!ui.$('#content') || (meal && (!modal.open || generation!==$('.modal-body',modal)))) return;
      editor(true,recipe,{meal,back:meal?()=>logForm(food,meal,null,back):null,after:back});
    } catch(e) {notify(e.message);}
  }

  function editor(recipe,model,options={}) {
    const start=model?.start || options.start || ui.day();
    const days=model?.weekdays || (options.items ? [civilDate(ui.day())] : week.map(([d])=>d));
    const kind=options.kind||(recipe?'recipes':'repeats'),combo=kind==='combos',planned=kind==='planned';
    const path=kind+(model?'/'+model.id:'');
    const items=model ? model.items.map((item,keep)=>({...item,keep})) : [...(options.items||[])];
    const label=recipe?'recipe':combo?'combination':planned?'plan':'repeat';
    openModal((model?'Edit ':'New ')+label,`<form class="plan-editor">
      <label>${recipe?'Recipe':combo||planned?'Meal':'Repeat'} name<input name="title" maxlength="100" placeholder="${recipe?'e.g. Blueberry oats':'e.g. Weekday breakfast'}" value="${esc(model?.name||options.name||'')}" required></label>
      ${recipe ? `<div class="fields">
        <label>Servings per batch<input name="servings" type="number" step="any" inputmode="decimal" required min="0.001" max="10000" value="${model?.servings??options.servings??1}"></label>
        <label>Finished weight (g)<input name="yieldG" type="number" step="any" inputmode="decimal" min="0.001" max="100000" placeholder="Optional" value="${model?.yieldG??''}"></label></div>
        <small>Weigh the whole finished batch without its container to log by grams or servings.</small>
        ${options.hint?`<small>Source yield · ${esc(options.hint)}. Verify servings and finished weight.</small>`:''}
        <div class="scale-row"><label>Batch multiplier<input name="factor" type="number" min="0.01" max="100" step="any" value="2" inputmode="decimal"></label>
        <button class="outline" type="button" data-scale>Scale batch</button>
        ${model?'<button type="button" class="outline" data-duplicate>Duplicate</button>':''}</div>
        <small>Scaling changes all quantities, servings and estimated yield. Reweigh after cooking. Duplicate copies the saved version.</small>` :
        combo?'':planned?`<div class="fields"><label>Plan date${dateInput('day',model?.day||options.date)}</label>
        <label>Meal<select name="meal">${mealOptions(model?.meal||defaultMeal())}</select></label></div>
        <small>Save this plan, then choose Log meal after eating.</small>`:
        `<div class="fields"><label>Start date${dateInput('start',start)}</label>
        <label>Meal<select name="meal">${mealOptions(model?.meal || options.meal || defaultMeal())}</select></label></div>
        <fieldset class="weekdays"><legend>Repeat on</legend><div>${week.map(([n,s])=>
          `<label><input name="weekday" type="checkbox" value="${n}" ${days.includes(n)?'checked':''}><span>${s}</span></label>`).join('')}</div></fieldset>
        <label class="active-check"><input type="checkbox" name="active" ${model?.active===false?'':'checked'}> Active · show in Diary for review</label>`}
      <section><div class="row"><h3>${recipe?'Ingredients':'Meal items'}</h3><button class="add-item" type="button">${icon('plus',17)} ${recipe?'Add ingredient':'Add item'}</button></div>
        <div class="lookup-item" hidden><input type="search" aria-label="Find ingredient or item" maxlength="100" placeholder="${recipe?'Search foods or saved barcodes':'Search foods and recipes'}">
        <div role="status"></div></div>
        <div class="item-list"></div>
      </section>
      <div class="preview-plan" aria-live="polite"></div>
      <small>Portions and nutrition are saved with this ${label}. Replace an item to use a newer version. Older diary entries stay unchanged.</small>
      ${errorArea}<div class="actions">${model&&!options.meal?`<button type="button" class="remove">${icon('trash-2',16)} ${kind==='repeats'?'Stop':'Delete'}</button>`:''}
        <button class="primary">Save ${label}</button></div>
    </form>`,options.back);
    const form=$('.plan-editor',modal), f=form.elements;
    const list=$('.item-list',form), preview=$('.preview-plan',form), picker=$('.lookup-item',form);
    const search=$('input',picker), results=$('[role=status]',picker);
    const number=name=>f[name].value===''?null:Number(f[name].value);
    function update() {
      const servings=recipe?number('servings'):1, yieldG=recipe?number('yieldG'):null;
      const valid=items.length && servings>0 && (yieldG==null || yieldG>0) && items.every(item=>item.amount>0);
      if(!valid) {
        preview.innerHTML=items.length?'<p>Check all quantities.</p>':'';
        return;
      }
      const food=recipeFood({servings,yieldG,items});
      const serving=portion(food,1,food.units.length-1);
      const open=$('details',preview)?.open;
      preview.innerHTML=`<div class="row"><b>${recipe?'Per serving':'Meal total'}</b>
        <small>${recipe ? (yieldG?fmt(yieldG/servings,2)+' g · ':'')+fmt(food.kcal)+' kcal / batch' : items.length+' items'}</small></div>
        ${nutrition(serving)}
        <details ${open?'open':''}><summary>Vitamins &amp; minerals</summary>
        <p>Partial totals include only the ingredients that report a value.</p>
        ${microRows(serving.micros,null,null,{},Object.fromEntries(food.partial.map(k=>[k,true])))}</details>`;
    }
    function redraw() {
      list.innerHTML=items.map(({food,unit,amount},i)=>`<div class="builder-item">
        <div class="row"><b>${esc(food.name)}</b><button type="button" data-remove="${i}" aria-label="Remove ${esc(food.name)}">${icon('x',17)}</button></div>
        <div class="portion-fields"><input aria-label="Amount for ${esc(food.name)}" type="number" step="any" required min="0.001" max="100000" inputmode="decimal" data-amount="${i}" value="${amount||''}">
        <select aria-label="Unit for ${esc(food.name)}" data-unit="${i}">${food.units.map(([name,size],j)=>
          `<option value="${j}" ${j===unit?'selected':''}>${esc(name)}${j?' ('+fmt(size,3)+' '+(food.measure||'g')+')':''}</option>`).join('')}</select></div></div>`).join('')
        || `<p>${recipe?'Add the foods in your batch.':'Add foods or recipes to the schedule.'}</p>`;
      list.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{items.splice(+b.dataset.remove,1);redraw();});
      list.querySelectorAll('[data-amount]').forEach(el=>el.oninput=()=>{
        items[el.dataset.amount].amount=Number(el.value);
        update();
      });
      list.querySelectorAll('[data-unit]').forEach(el=>el.onchange=()=>{
        const item=items[el.dataset.unit], {food,unit,amount}=item;
        item.unit=+el.value;
        item.amount=Number((amount*food.units[unit][1]/food.units[item.unit][1]).toFixed(8));
        $('[data-amount="'+el.dataset.unit+'"]',list).value=item.amount||'';
        update();
      });
      update();
    }
    let query=0,timer;
    async function find() {
      const seq=++query;
      try {
        const list=await api('foods?'+new URLSearchParams({q:search.value,ingredients:recipe?'1':'0'}));
        if(seq!==query || !form.isConnected) return;
        results.innerHTML=list.map((food,i)=>`<button type="button" data-use="${i}">
          <span class="plan-name"><b>${esc(food.name)}</b><small>${food.recipe?recipeLabel(food):`${food.revision?'My foods':food.localName?esc(food.localName)+' · USDA':'USDA'} · ${fmt(food.kcal)} kcal / ${fmt(food.base,2)} ${food.measure||'g'}`}</small></span>${icon('plus',16)}</button>`).join('')
          || '<p>No matches. Save a new food in Foods first.</p>';
        results.querySelectorAll('button').forEach(b=>b.onclick=()=>{
          const food=list[b.dataset.use], unit=food.revision && food.units.length>1?1:0;
          items.push({food,unit,amount:unit||food.recipe?1:100});
          picker.hidden=true;
          redraw();
          const input=$('[data-amount="'+(items.length-1)+'"]',form);
          input.focus();
          input.select();
        });
      } catch(e) {if(seq===query)results.textContent=e.message;}
    }
    $('.add-item',form).onclick=()=>{
      picker.hidden=!picker.hidden;
      if(!picker.hidden) {search.value='';results.textContent='Loading…';search.focus();find();}
    };
    search.oninput=()=>{clearTimeout(timer);query++;results.textContent='Searching…';timer=setTimeout(find,130);};
    search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();clearTimeout(timer);find();}};
    if(recipe) {
      f.servings.oninput=f.yieldG.oninput=update;
      $('[data-scale]',form).onclick=()=>{
        const factor=number('factor'),scaled=n=>+(n*factor).toFixed(8);
        if(!items.length||!factor||!f.factor.reportValidity()||!number('servings')||
            scaled(number('servings'))>10000||scaled(number('servings'))<0.001||
            (number('yieldG')!=null&&(scaled(number('yieldG'))>100000||scaled(number('yieldG'))<0.001))||
            items.some(i=>scaled(i.amount)<0.001||scaled(i.amount)>100000||
              portion(i.food,scaled(i.amount),i.unit).grams>100000))
          return showError(Error('Add ingredients and check the scaled quantities.'),form);
        f.servings.value=scaled(number('servings'));
        if(number('yieldG')!=null) f.yieldG.value=scaled(number('yieldG'));
        for(const item of items) item.amount=scaled(item.amount);
        f.factor.value=1;
        redraw();notify('Scaled preview · save to keep');
      };
      if(model) $('[data-duplicate]',form).onclick=async e=>{
        const button=e.currentTarget;
        button.disabled=true;
        try {
          const saved=await api(path+'/duplicate','POST',{revision:model.revision});
          const copy=await api('recipes/'+saved.id);
          if(form.isConnected) {await render();editor(true,copy);notify('Saved a separate copy');}
        } catch(e){showError(e,form);} finally {button.disabled=false;}
      };
    }
    redraw();
    if($('.remove',form)) $('.remove',form).onclick=()=>confirmDelete(label,
      (kind==='repeats'?'Stop repeating ':'Remove ')+model.name+'? Existing diary entries will stay in place.',
      path,model.revision,()=>editor(recipe,model,options));
    submitForm(form,async fields=>{
      if(!items.length) throw new Error(recipe?'Add at least one ingredient.':'Add at least one item.');
      const data={name:fields.get('title'),revision:model?.revision,
        items:items.map(({food,keep,entryId,entryRevision,amount,unit})=>
          ({foodId:food.id,foodRevision:food.revision,keep,entryId,entryRevision,amount,unit}))};
      if(recipe) Object.assign(data,{servings:number('servings'),yieldG:number('yieldG')});
      else if(planned) Object.assign(data,{day:fields.get('day'),meal:fields.get('meal'),
        comboId:options.combo?.id,comboRevision:options.combo?.revision});
      else if(!combo) Object.assign(data,{start:fields.get('start'),weekdays:fields.getAll('weekday').map(Number),
        meal:fields.get('meal'),active:fields.has('active')});
      const saved=await api(path,model?'PUT':'POST',data);
      if(!form.isConnected) return;
      if(options.done) {
        await render();await options.done(data.day);notify(planned?'Planned for '+dateText(data.day):'Combination saved');return;
      }
      if(recipe && options.meal) {
        await render();
        return logForm(saved,options.meal,null,options.after);
      }
      modal.close();
      if(recipe) await ui.recipes();
      else await render();
      notify(recipe?'Recipe saved':data.active?'Schedule saved':'Schedule paused');
    });
  }
  const newRecipe=(meal,back)=>editor(true,null,{meal,back,after:back});
  async function starters() {
    openModal('家常菜 · Home cooking',`<div class="n-view"><p>Choose a starting point for two servings. Replace the sample ingredients and amounts with yours, including oil, sauces and salt. Weigh the finished batch to log by weight.</p><div class="choices">Loading…</div></div>`);
    const list=$('.choices',modal);
    try {
      const recipes=await api('templates');
      list.innerHTML=recipes.map((r,i)=>`<button class="n-row" data-starter="${i}"><span><b>${esc(r.name)}</b><small>${r.items.map(e=>esc(e.food.localName)).join(' · ')}</small></span>${icon('chevron-right',16)}</button>`).join('');
      list.querySelectorAll('[data-starter]').forEach(b=>b.onclick=()=>editor(true,null,{...recipes[b.dataset.starter],back:starters,hint:'Editable example for two'}));
    }catch(e){list.textContent=e.message;}
  }
  const fromEntries=list=>editor(true,null,{items:list.map(({id,revision,food,amount,unit})=>({food,amount,unit,entryId:id,entryRevision:revision}))});
  return { starters, fromEntries, actions, dueRows, bind, recipeLabel, editRecipe, newRecipe };
}
