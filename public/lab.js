import {micro,labels,sum,shift,validDay} from './shared.js';
import {intake,score,gaps} from './nutrition.js';
import {scoreSets,massRatio,reference,ratioKey} from './well.js';

export function lab(ui,history) {
  const {$,esc,api,modal,openModal,fmt,display,submitForm,errorArea,notify,showError,day,defaultMeal,logForm,portionText}=ui;
  const fields=Object.keys(micro).sort((a,b)=>labels[a].localeCompare(labels[b]));
  const options=k=>fields.map(id=>`<option value="${id}" ${id===k?'selected':''}>${labels[id]} (${micro[id][1]})</option>`).join('');
  const chart=(k,d,source)=>{modal.close();history(k,d,source);};
  async function open(data,source='all') {
    const d=data.day;
    openModal('Nutrition insights','<div class="lab v-stack">Loading…</div>');
    const root=$('.lab',modal);
    try{
      const s=await api('wellness');
      if(!root.isConnected)return;
      const entries=intake(data.entries,source),totals=sum(entries);
      const sets={...scoreSets,Personal:ui.prefs().scoreKeys};
      const back=()=>open(data,source);
      root.innerHTML=`<div class="v-actions">${['all','foods','supplements'].map(k=>`<button data-source="${k}" aria-pressed="${k===source}">${k==='all'?'All':k==='foods'?'Foods':'Supplements'}</button>`).join('')}</div>
        <div class="score-grid">${Object.entries(sets).map(([name,list])=>{
          const s=score(totals,entries.length,data.targets,list);
          return `<button class="v-box" data-score="${name}"><small>${name}</small>
            <h2>${s.percent==null?'—':fmt(s.percent,1)+'%'}</h2><small>${s.coverage}/${s.rows.length} goals covered</small></button>`;
        }).join('')}</div>
        <small>Tap a score to see included goals. Equal weights, capped at 100%. Above a limit, use limit ÷ intake. Missing and incomplete goals stay out. Trends reflect your current score selection.</small>
        <div class="v-actions"><button data-density>Food density</button><button data-rank>Priorities</button></div>
        <div class="row"><h3>Mass ratios</h3><button data-pairs>Edit ratios</button></div>
        <div>${s.pairs.map(([a,b],i)=>{
          const r=massRatio({...totals,count:entries.length},[a,b]);
          return `<button class="n-row" data-ratio="${i}"><span>${labels[a]} / ${labels[b]}</span><b>${r==null?'—':r>0&&r<.0001?'&lt;0.0001':fmt(r,4)+' ∶ 1'}</b></button>`;
        }).join('')}</div>
        <small>Tap to chart. Uses matching mass units and fully reported values only. Zero denominators stay blank. Trends keeps your source selection.</small>
        <div class="row"><h3>Patterns</h3><select aria-label="Analysis length" name="length">${[30,90,180,365].map(n=>`<option value="${n}">${n} days</option>`).join('')}</select></div>
        <small>Days below minimum or above limit. Only complete days with reported data count. Matched days use their own goals. These are observations, not clinical assessments.</small>
        <div class="patterns"></div>`;
      root.querySelectorAll('[data-source]').forEach(b=>b.onclick=()=>open(data,b.dataset.source));
      root.querySelectorAll('[data-score]').forEach(b=>b.onclick=()=>{
        const name=b.dataset.score;
        const rows=score(totals,entries.length,data.targets,sets[name]).rows;
        openModal(name+' score',`<div class="v-stack"><p>${d} · ${source}. Choose individual daily goals in Targets. Personal score choices are in Diary → Customize.</p>
          <button data-chart class="outline">Chart history</button>
          <div>${rows.map(r=>`<div class="n-row">${labels[r.key]}<b>${r.fraction==null?'No full data':fmt(r.fraction*100,1)+'%'}</b></div>`).join('')||'<p>No active goals in this group.</p>'}</div></div>`,back);
        $('[data-chart]',modal).onclick=()=>chart('score_'+name,d,source);
      });
      root.querySelectorAll('[data-ratio]').forEach(b=>b.onclick=()=>chart(ratioKey(s.pairs[b.dataset.ratio]),d,source));
      $('[data-density]',root).onclick=()=>rank(back);
      $('[data-rank]',root).onclick=()=>configure(s,false,back);
      $('[data-pairs]',root).onclick=()=>configure(s,true,back);
      const length=$('[name=length]',root),out=$('.patterns',root);
      let sequence=0;
      length.onchange=async()=>{
        const n=++sequence;
        try{
          const from=shift(d,1-Number(length.value));
          const {days}=await api('report?from='+(validDay(from)?from:'1900-01-01')+'&to='+d+'&source='+source);
          if(n!==sequence)return;
          out.innerHTML=gaps(days).map(r=>`<div class="n-row"><span><b>${labels[r.key]}</b><small>Coverage ${r.known}/${r.eligible} eligible days</small></span>
            <strong>${r.known?r.low+' low · '+r.high+' high':'—'}</strong></div>`).join('')||'<small>No complete days with goals and matching entries.</small>';
        }catch(e){out.textContent=e.message;}
      };length.onchange();
    }catch(e){root.textContent=e.message;}
  }
  function configure(s,ratios,back) {
    const rows=structuredClone(ratios?s.pairs:s.priorities);
    openModal(ratios?'Custom ratios':'Food priorities',`<form>
      <p>${ratios?'Choose two different nutrients. Units convert to a common mass before division. Save up to 12 pairs.':'Choose up to eight nutrients. Find portions gives these goals twice the weight when they are set and still open. Sodium and partial goals are excluded.'}</p>
      <div data-list></div><div class="fields"><label>${ratios?'Numerator':'Nutrient'}<select name="first">${options('iron')}</select></label>
      ${ratios?`<label>Denominator<select name="second">${options('zinc')}</select></label>`:''}</div>
      <button class="outline" type="button" data-append>+ Add</button>${errorArea}<button class="primary">Save choices</button></form>`,back);
    const form=$('form',modal),f=form.elements,list=$('[data-list]',form);
    function draw(){
      list.innerHTML=rows.map((item,i)=>`<div class="n-row"><span>${ratios?item.map(k=>labels[k]).join(' / '):labels[item]}</span>
        <button type="button" data-remove="${i}">Remove</button></div>`).join('');
      list.querySelectorAll('button').forEach(b=>b.onclick=()=>{rows.splice(+b.dataset.remove,1);draw();});
    }
    draw();$('[data-append]',form).onclick=()=>{
      if(!ratios&&f.first.value==='sodium')return showError(Error('Sodium is excluded from priorities.'),form);
      rows.push(ratios?[f.first.value,f.second.value]:f.first.value);draw();
    };
    submitForm(form,async()=>{
      await api('wellness','PUT',{revision:s.revision,[ratios?'pairs':'priorities']:rows});
      await back();
    });
  }
  function rank(back,prior={}) {
    openModal('Nutrient density',`<form class="density"><label>Nutrient<select name="key">${options(prior.key??'iron')}</select></label>
      <div class="fields"><label>Compare per<select name="basis"><option value="energy">100 kcal</option><option value="mass">100 g</option><option value="serving">Serving</option></select></label>
      <label>Search in<select name="scope"><option value="all">All foods</option><option value="mine">My library</option><option value="recipes">Recipes only</option></select></label></div>
      <label>Filter · optional<input type="search" name="q" maxlength="80" value="${esc(prior.q??'')}"></label>
      ${errorArea}<button class="primary">Rank foods</button><small>Highest reported values. Serving uses the first USDA household portion or one saved serving. Supplements and partial values are excluded. A comparison portion can be far larger than a typical meal.</small>
      <div class="ranked"></div></form>`,back);
    const form=$('.density',modal),out=$('.ranked',form);
    for(const k of ['key','basis','scope'])if(prior[k])form.elements[k].value=prior[k];
    submitForm(form,async fields=>{
      const args=Object.fromEntries(fields),rows=await api('density?'+new URLSearchParams(fields));
      out.innerHTML=rows.map((r,i)=>`<button type="button" class="n-row" data-ranked="${i}"><span><b>${esc(r.food.name)}</b>
        <small>${esc(portionText(r))} · ${fmt(r.kcal,1)} kcal</small></span><b>${esc(display(r.n,args.key))}</b></button>`).join('')||'<p>No matching portions with known amounts.</p>';
      out.querySelectorAll('button').forEach(b=>b.onclick=()=>{
        const item=rows[b.dataset.ranked];logForm(item.food,defaultMeal(),null,()=>rank(back,args),item);
      });
    });
    form.requestSubmit();
  }
  async function references(form) {
    openModal('Dietary reference preview','<div class="ref-preview v-stack">Loading saved profile…</div>');
    const root=$('.ref-preview',modal);
    try{
      const {settings:p}=await api('profile');
      if(!root.isConnected)return;
      if(!reference(p)){root.textContent='Save an adult profile (19 or older) in Profile & energy before using this optional preview.';return;}
      root.innerHTML=`<p>Health Canada reference tables · ${p.age} years · ${p.sex}. General population values. Personal needs can differ. No adjustments for conditions, smoking, medications or dietary restrictions.</p>
        <label>Reference group<select name="stage"><option value="adult">Adult</option>${p.sex==='female'&&p.age<=50?'<option value="pregnancy">Pregnancy</option><option value="lactation">Lactation</option>':''}</select></label>
        <small>Only these 16 directly comparable nutrients are supported. Values are recommended dietary allowances (RDA) except potassium, an adequate intake (AI). No upper limits or calorie values will change.</small>
        <div class="reference-list"></div><small>Sources · <a rel="noreferrer" target="_blank" href="https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-elements.html">Elements</a> / <a rel="noreferrer" target="_blank" href="https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-vitamins.html">Vitamins</a></small>
        <small>Check individual values, apply to this form, then use Save targets to confirm the date. The selected reference group is not saved.</small>
        ${errorArea}<button class="primary">Apply selected to preview</button>`;
      const stage=$('select',root),list=$('.reference-list',root);
      stage.onchange=()=>{
        const values=reference(p,stage.value);
        list.innerHTML=Object.entries(values).map(([k,n])=>{
          const old=form.elements['micro-'+k].value;
          return `<label class="n-row"><span>${labels[k]} <small>${old?esc(display(+old,k)):'Unset'} → ${esc(display(n,k))} · ${k==='potassium'?'AI':'RDA'}</small></span><input type="checkbox" value="${k}"></label>`;
        }).join('');
      };stage.onchange();
      $('.primary',root).onclick=()=>{
        const selected=list.querySelectorAll(':checked'),values=reference(p,stage.value);
        if(!selected.length)return showError(Error('Select at least one value.'),root);
        for(const b of selected)form.elements['micro-'+b.value].value=values[b.value];
        const details=$('.nutrient-fields',form);details.open=true;
        const search=$('[data-field-filter]',details);search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));
        modal.close();details.scrollIntoView();notify('Preview only · save targets to apply');
      };
    }catch(e){root.textContent=e.message;}
  }
  return {open,rank,references};
}
