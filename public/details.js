import {labels,nutrients,groups,portion,sum,shift,validDay} from './shared.js';
import {bounds,value,score,partial,gaps,intake,ratios} from './nutrition.js';

export function details(ui,goalUI,editTargets) {
  const {api,$,esc,icon,modal,fmt,display,openModal,dateText,submitForm,errorArea,render,notify,logForm,defaultMeal,portionText}=ui;
  const amount=(n,k)=>esc(display(n,k));
  const tools=()=>`<div class="n-actions">
    <button data-fit>Find portions</button><button data-gaps>Goal history</button>
    <button data-preferences>Customize</button></div>`;
  function highlights(data) {
    const {entries,targets,totals}=data;
    return `<div class="highlights">${ui.prefs().highlights.map(k=>{
      const n=entries.length?value(totals,k):null,{min,max}=bounds(targets,k);
      return `<button data-highlight="${k}"><small>${labels[k]}</small>
        <b>${amount(n,k)}${n!=null && partial(totals,entries.length,k)?'*':''}</b>
        ${max!=null?`<small class="${n>max?'above':''}">Limit ${amount(max,k)}</small>`:min?`<progress max="${min}" value="${n??0}" aria-label="${labels[k]}"></progress>`:''}</button>`;
    }).join('')}</div>`;
  }
  function bind(main,data) {
    main.querySelectorAll('[data-highlight]').forEach(b=>b.onclick=()=>contributors(data,b.dataset.highlight,()=>show(data)));
    main.querySelectorAll('[data-breakdown]').forEach(b=>b.onclick=()=>show(data,b.dataset.breakdown));
    $('[data-preferences]',main).onclick=preferences;
    $('[data-fit]',main).onclick=()=>fit(data);
    $('[data-gaps]',main).onclick=()=>history(data.day);
  }
  function preferences() {
    const p=ui.prefs(),list=structuredClone(p.groups);
    openModal('Customize diary',`<form class="tune"><h3>Meal groups</h3>
      <small>Names and order apply across your account, including previous days and plans. Keep existing groups for history.</small>
      <div class="order"></div><button type="button" class="outline" data-newgroup>${icon('plus',17)} Add group</button>
      <h3>Highlights &amp; nutrition score</h3>
      <p>Pin up to eight daily values. Pick the targets to include in your score. Unset goals stay out.</p>
      <div class="checks"><b>Nutrient</b><b>Pin</b><b>Score</b></div>
      ${Object.entries({'Energy & macros':nutrients,...groups}).map(([name,ks])=>`<details><summary>${name}</summary>${ks.map(k=>`<div class="checks"><span>${labels[k]}</span>
        ${['highlights','scoreKeys'].map((field,i)=>`<input type="checkbox" name="${field}" value="${k}" aria-label="${i?'Score':'Pin'} ${labels[k]}" ${p[field].includes(k)?'checked':''}>`).join('')}</div>`).join('')}</details>`).join('')}
      ${errorArea}<button class="primary">Save preferences</button></form>`);
    const root=$('.order',modal),add=$('[data-newgroup]',modal);
    function draw() {
      root.innerHTML=list.map((g,i)=>`<div class="group-name"><input aria-label="Meal ${i+1}" maxlength="30" value="${esc(g.name)}" required>
        <button type="button" aria-label="Move group ${i+1} up" ${i?'':'disabled'}>↑</button>
        <button type="button" aria-label="Move group ${i+1} down" ${i+1<list.length?'':'disabled'}>↓</button></div>`).join('');
      root.querySelectorAll('.group-name').forEach((div,i)=>{
        $('input',div).oninput=e=>list[i].name=e.target.value;
        div.querySelectorAll('button').forEach((b,j)=>b.onclick=()=>{
          const dest=i+(j?1:-1);
          list.splice(dest,0,...list.splice(i,1));draw();
          $('input',root.children[dest]).focus();
        });
      });
      add.hidden=list.length>=12;
    }
    add.onclick=()=>{
      const id=Array.from({length:8},(_,i)=>'group'+(i+1)).find(k=>!list.some(g=>g.id===k));
      list.push({id,name:''});draw();$('input',root.lastElementChild).focus();
    };
    draw();
    submitForm($('form',modal),async fields=>{
      await api('preferences','PUT',{revision:p.revision,groups:list,highlights:fields.getAll('highlights'),scoreKeys:fields.getAll('scoreKeys')});
      modal.close();await render();notify('Diary preferences saved');
    });
  }
  function contributors({entries,day,targets},key,back) {
    const rows=entries.map(e=>({...e,n:value(portion(e.food,e.amount,e.unit),key)})).sort((a,b)=>(b.n??-1)-(a.n??-1));
    const total=sum(entries),n=entries.length?value(total,key):null,known=rows.filter(r=>r.n!=null);
    const {min,max}=bounds(targets,key);
    openModal(labels[key],`<div class="n-view"><div class="n-score">
      <small>${dateText(day)} · ${known.length}/${entries.length} entries report a value</small>
      <h2>${amount(n,key)} ${n!=null && partial(total,entries.length,key)?' · partial':''}</h2>
      <small>${min?'Daily target '+amount(min,key):''} ${max!=null?' · Daily limit '+amount(max,key):''}</small></div>
      <h3>Contributors</h3><small>Ranked by logged amount. * indicates partial data.</small>
      ${rows.map(e=>`<div class="n-row"><span><b>${esc(e.food.name)}</b>
      <small>${e.food.supplement?'Supplement · ':''}${esc(ui.mealName(e.meal))} · ${esc(portionText(e))}</small>
      ${e.n!=null && n?`<progress aria-label="Contribution" value="${e.n}" max="${n}"></progress>`:''}</span>
      <b>${amount(e.n,key)}${e.food.partial?.includes(key)?'*':''}</b></div>`).join('')||'<p>No entries here yet.</p>'}
      </div>`,back);
  }
  function show(data,meal,source='all') {
    const {day,targets}=data;
    const entries=intake(meal?data.entries.filter(e=>e.meal===meal):data.entries,source);
    const totals=sum(entries),count=entries.length,s=score(totals,count,targets,ui.prefs().scoreKeys);
    const back=()=>show(data,meal,source);
    openModal(meal?esc(ui.mealName(meal)):'Daily nutrition',`<div class="micro-detail n-view">
      <div class="row"><strong>${dateText(day,{weekday:'short',month:'short',day:'numeric'})} · ${count} entries</strong>
        <a href="#targets">${icon('sliders-horizontal',16)} Edit targets</a></div>
      <div class="n-actions">${Object.entries({all:'All',foods:'Foods',supplements:'Supplements'}).map(([k,l])=>`<button data-only="${k}" aria-pressed="${source===k}">${l}</button>`).join('')}</div>
      ${!meal && source==='all'?`<details class="n-score"><summary>Nutrition score · ${s.percent==null?'—':fmt(s.percent,1)+'%'}
        <small>${s.coverage} of ${s.rows.length} goals fully reported</small></summary>
        <p>Mean of selected daily goal percentages, capped at 100%. Above an upper limit, use limit divided by intake. A limit alone counts as 100% within range. Missing or partial values are excluded. This describes your log, not health.</p>
        ${s.rows.map(r=>`<div class="n-row">${labels[r.key]}<b>${r.fraction==null?'—':fmt(r.fraction*100,1)+'%'}</b></div>`).join('')||'<small>Choose goals in Targets and Customize.</small>'}</details>
        <div class="n-actions"><button data-ideas>${icon('apple',16)} Food ideas for your goals</button><button data-fit>Find portions</button></div>`:''}
      <details class="ratios"><summary>Nutrient ratios</summary><small>By mass. * indicates a ratio of partial amounts. Missing data or a zero denominator gives no ratio.</small>
        ${ratios(totals,count).map(r=>`<div class="n-row">${labels[r.a]} / ${labels[r.b]}<b>${r.result==null?'—':(r.result>0&&r.result<.001?'&lt;0.001':fmt(r.result,3))+' ∶ 1'+(r.partial?' *':'')}</b></div>`).join('')}</details>
      <small>Tap a row for contributors. Targets are for the whole day. A dash means unreported. Fractions show entry coverage. Partial includes incomplete recipes and sums of known omega components.</small>
      <input type="search" aria-label="Filter nutrients" placeholder="Find a nutrient">
      <section class="micro-group"><h3>Energy &amp; macros</h3>${nutrients.map(k=>`<div class="micro-item" data-micro="${k}"><div class="row">${labels[k]}<strong>${amount(count?totals[k]:null,k)} / ${amount(targets[k],k)}</strong></div></div>`).join('')}</section>
      ${ui.microRows(totals.micros,totals.reported,count,targets.micros,totals.partial)}
      <small>Net carbs use total carbohydrate minus fiber, or available carbohydrate as labeled.</small></div>`);
    modal.querySelectorAll('[data-only]').forEach(b=>b.onclick=()=>show(data,meal,b.dataset.only));
    if($('[data-ideas]',modal)) {
      $('[data-ideas]',modal).onclick=()=>goalUI.suggestions(data);
      $('[data-fit]',modal).onclick=()=>fit(data,back);
    }
    $('a[href="#targets"]',modal).onclick=editTargets;
    $('input[type=search]',modal).oninput=e=>{
      const q=e.target.value.toLowerCase().trim();
      modal.querySelectorAll('.micro-group').forEach(group=>{
        group.querySelectorAll('[data-micro]').forEach(el=>el.hidden=!labels[el.dataset.micro].toLowerCase().includes(q));
        group.hidden=!$('[data-micro]:not([hidden])',group);
      });
    };
    modal.querySelectorAll('[data-micro]').forEach(el=>{
      const k=el.dataset.micro,max=targets.maxima?.[k];
      if(max!=null) {
        const n=value(totals,k);
        el.insertAdjacentHTML('beforeend',`<small class="${n>max?'above':''}">Limit ${amount(max,k)} ${n>max?' · Above limit':''}</small>`);
      }
      el.tabIndex=0;el.setAttribute('role','button');
      el.onclick=()=>contributors({entries,day,targets},k,()=>{
        back();$(`[data-micro="${k}"]`,modal).focus();
      });
      el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();el.click();}};
    });
  }
  function history(day) {
    openModal('Goal history',`<div class="n-view"><div class="n-actions">${[7,30,90].map(d=>`<button data-span="${d}">${d} days</button>`).join('')}</div>
      <p>Through ${day}. Uses each day’s own targets. Counts only completed days with logged entries and full coverage for that nutrient. These are recorded gaps, not deficiencies.</p>
      <div class="n-history" aria-live="polite"></div></div>`);
    const out=$('.n-history',modal);
    let seq=0;
    modal.querySelectorAll('[data-span]').forEach(b=>b.onclick=async()=>{
      const request=++seq,from=shift(day,1-Number(b.dataset.span));
      modal.querySelectorAll('[data-span]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn===b)));
      out.textContent='Checking complete days…';
      try {
        const {days}=await api('report?from='+(validDay(from)?from:'1900-01-01')+'&to='+day);
        if(request!==seq) return;
        const rows=gaps(days);
        out.innerHTML=`<div class="n-score"><b>${days.filter(d=>d.details.complete&&d.count).length} of ${days.length} days complete with entries</b>
          <small>${rows.filter(r=>r.low>1).length} goals below target on multiple days</small></div>
          ${rows.map(r=>`<div class="n-row"><span><b>${labels[r.key]}</b><small>Coverage ${r.known}/${r.eligible} days with a goal</small></span>
            <b>${r.known?r.low+' low · '+r.high+' high':'—'}</b></div>`).join('')||'<p>Mark logged days complete in your diary to begin.</p>'}`;
      } catch(e) {out.textContent=e.message;}
    });
    $('[data-span]',modal).click();
  }
  function fit(data,back,budget,filter='all') {
    const remaining=Math.max(0,data.targets.kcal-data.totals.kcal);
    openModal('Find portions',`<div class="n-view"><form><label>Search in<select name="pool">${Object.entries({all:'Library & staples',mine:'My foods & recipes',recipes:'Recipes',favorites:'Favorites'}).map(([id,text])=>`<option value="${id}" ${filter===id?'selected':''}>${text}</option>`).join('')}</select></label>
      <label>Energy budget · ${fmt(remaining,1)} kcal left
      <input type="number" step="any" min="0.01" max="100000" name="budget" required value="${budget??Math.min(500,Math.floor(remaining))}"></label>
      ${errorArea}<button class="primary">Find matches</button></form>
      <small>Ranks portions within both budgets. Skips incomplete goals, sodium as a goal, supplements and known limit conflicts. Check the label before logging.</small>
      <div class="matches" aria-live="polite"></div></div>`,back);
    const form=$('form',modal),out=$('.matches',modal);
    submitForm(form,async fields=>{
      const budget=Number(fields.get('budget')),pool=fields.get('pool');
      const results=await api('ideas?day='+data.day+'&budget='+budget+'&filter='+pool);
      out.innerHTML=results.map((r,i)=>`<button class="n-row" data-match="${i}"><span><b>${esc(r.food.name)}</b>
        <small>${r.food.localName?esc(r.food.localName)+' · ':''}${esc(portionText(r))} · ${fmt(r.kcal)} kcal</small>
        <small>${r.gains.slice(0,3).map(g=>labels[g.k]+' +'+amount(g.add,g.k)).join(' · ')}</small>
        ${r.uncertain?'<small>Some limit values missing</small>':''}</span>${icon('chevron-right',17)}</button>`).join('')||'<p>No matching portion with reported amounts fits these goals.</p>';
      out.querySelectorAll('[data-match]').forEach(b=>b.onclick=()=>{
        const r=results[b.dataset.match];
        logForm(r.food,defaultMeal(),null,()=>fit(data,back,budget,pool),r);
      });
    });
    if(remaining>=1) form.requestSubmit();
    else out.textContent='No energy budget remains for this day.';
  }
  return {highlights,show,tools,bind,preferences};
}
