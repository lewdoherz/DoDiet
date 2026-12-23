import { activities, estimate, plannedEnergy, splitMacros, lb, inch, labels } from './shared.js';

// All calculations run locally. The profile is saved separately from explicit targets.
export function profileTools({ $, modal, fmt, icon, errorArea, api, notify, openModal, submitForm }) {
  const keys=['protein','carbs','fat'];
  const actions=()=>`<div class="plan-actions target-actions">
    <button type="button" data-profile>${icon('user-round',18)} Profile &amp; energy</button>
    <button type="button" data-ratios>${icon('levels',18)} Macro ratios</button></div>
    <div class="macro-mode"><span></span><button type="button" data-fixed>Use fixed grams</button></div>
    <div role="status" class="pending-targets" hidden></div>`;
  function mark(targets) {
    const banner=$('.pending-targets',targets);
    banner.hidden=false;
    banner.textContent='Preview applied to this form. Check the numbers, then choose Save targets to update your diary.';
  }
  function bind(targets,initial) {
    let active=initial??null;
    const energy=targets.elements.kcal;
    const fixed=$('[data-fixed]',targets);
    const status=$('.macro-mode span',targets);
    function recalculate() {
      const grams=active && splitMacros(Number(energy.value),active);
      const invalid=active && !grams;
      energy.setCustomValidity(invalid?'Review calories and ratios. Each macro must provide 1–5,000 grams.':'');
      if(grams) keys.forEach((key,i)=>{targets.elements[key].value=grams[i];});
      status.textContent=invalid?'Check calories and ratios. The last valid grams are shown.':
        active?`Ratios · ${active[0]}% protein, ${active[1]}% carbs, ${active[2]}% fat. Grams follow calories.`:
        'Fixed grams · Changing calories keeps your macro goals.';
    }
    function setMode(next) {
      active=next;
      fixed.hidden=!active;
      keys.forEach(key=>{targets.elements[key].readOnly=!!active;});
      recalculate();
    }
    setMode(active);
    energy.addEventListener('input',recalculate);
    fixed.onclick=()=>{setMode(null);mark(targets);};
    $('[data-ratios]',targets).onclick=()=>ratios(targets,active,values=>{setMode(values);mark(targets);});
    $('[data-profile]',targets).onclick=async()=>{
      try {
        const record=await api('profile');
        if(targets.isConnected && !modal.open) editor(targets,record);
      } catch(e) {notify(e.message);}
    };
    return ()=>active;
  }
  function editor(targets,{settings,revision}) {
    const p=settings||{};
    const input=(label,key,max,step='any')=>`<label><span>${label}</span>
      <input type="number" name="${key}" value="${p[key]??''}" min="${key==='age'?19:1}" max="${max}"
        step="${step}" inputmode="${step==='any'?'decimal':'numeric'}" ${key==='goal'?'placeholder="Optional"':'required'}></label>`;
    openModal('Profile &amp; energy',`<form class="profile-editor">
      <p>Optional estimate for adults ages 19–78. Use your current measurements. Update your age each year.</p>
      <div class="fields">
        <label>Units<select name="units"><option value="metric">cm / kg</option><option value="imperial">in / lb</option></select></label>
        ${input('Age (years)','age',78,1)}
        <label>Equation sex<select name="sex" required><option value="">Choose…</option><option value="female">Female</option><option value="male">Male</option></select></label>
        ${input('Height','height',300)}
        ${input('Weight','weight',1500)}
        ${input('Goal','goal',1500)}
      </div>
      <label>Usual activity<select name="activity" required><option value="">Choose activity…</option>${activities.map(([label,factor],i)=>
        `<option value="${i}">${label} · ×${factor}</option>`).join('')}</select></label>
      <div class="fields adjustment">
        <label>Energy plan<select name="direction">
          <option value="0">Maintain</option><option value="-1">Subtract (−)</option><option value="1">Add (+)</option>
        </select></label>
        <label>Change (kcal/day)<input name="change" type="number" min="1" max="500" step="1" inputmode="numeric" required placeholder="0" disabled></label>
      </div>
      <div class="energy-preview" aria-live="polite"></div>
      <details><summary>How this works</summary>
        <p>Mifflin–St Jeor resting energy (BMR estimate) = 10 × kg + 6.25 × cm − 5 × age, plus 5 for male or minus 161 for female. One inch is 2.54 cm and one pound is 0.45359237 kg.</p>
        <p>Maintenance multiplies unrounded resting energy by the activity factor. No exercise calories are added separately. This adult estimate may be inaccurate for you, including during pregnancy or nursing. It is not a prescribed intake.</p>
        <p>Only the change you enter is added or subtracted. This preview limits changes to 20% of maintenance or 500 kcal/day, whichever is smaller. It won’t apply a result below estimated resting energy or 1,000 kcal/day. These limits don’t determine what is safe for you.</p>
      </details>
      <small>Goal weight only shows the difference. You choose any adjustment. You can also enter calories directly in Targets.</small>
      ${errorArea}
      <button type="button" class="outline" data-apply>Apply to target preview</button>
      <button class="primary" data-save>Save profile only</button>
      <small>Apply fills the calorie field and recalculates any active macro ratios. Save your profile separately to reuse it. Neither action saves targets.</small>
      ${settings?'<button type="button" class="remove">Clear profile</button>':''}
    </form>`);
    const form=$('.profile-editor',modal), f=form.elements;
    let units=p.units||'metric';
    f.units.value=units;
    f.sex.value=p.sex||'';
    f.activity.value=p.activity??'';
    f.direction.value=String(Math.sign(p.adjustment||0));
    f.change.value=p.adjustment?Math.abs(p.adjustment):'';
    function measurements() {
      const read=key=>f[key].value==='' ? null : Number(f[key].value);
      const change=read('change');
      const adjustment=f.direction.value==='0'?0:change>0?change*Number(f.direction.value):null;
      return {units,age:read('age'),height:read('height'),weight:read('weight'),goal:read('goal'),sex:f.sex.value,activity:read('activity'),adjustment};
    }
    // Avoid accumulating conversion drift while the units toggle back and forth.
    const originals={};
    for(const key of ['height','weight','goal']) {
      originals[key]={unit:units,value:f[key].value};
      f[key].oninput=()=>{originals[key]={unit:units,value:f[key].value};};
    }
    function update() {
      units=f.units.value;
      const metric=units==='metric';
      const mass=metric?'kg':'lb';
      for(const [key,initial] of Object.entries(originals)) {
        const scale=key==='height'?inch:lb;
        if(initial.unit===units) {
          if(f[key].value!==initial.value) f[key].value=initial.value;
        } else f[key].value=initial.value===''?'':Number((+initial.value*(metric?scale:1/scale)).toFixed(6));
        const unit=key==='height'?(metric?'cm':'in'):mass;
        f[key].previousElementSibling.textContent=({height:'Height',weight:'Weight',goal:'Goal weight'})[key]+' ('+unit+')';
      }
      f.change.disabled=f.direction.value==='0';
      if(f.change.disabled) f.change.value='';
      const m=measurements(), n=estimate(m), delta=m.goal==null?null:m.goal-m.weight;
      const planned=plannedEnergy(n,m.adjustment);
      const sign=m.adjustment<0?'−':'+';
      const preview=$('.energy-preview',form);
      preview.innerHTML=n?`<div><span>Resting energy</span><b>${fmt(n.resting)} kcal</b></div>
        <div><span>Maintenance</span><b>${fmt(n.kcal)} kcal/day</b></div>
        ${planned==null?'<small>Check your measurements or choose a smaller whole-number change. See the limits below.</small>':
          m.adjustment?`<div class="adjusted-energy"><span>${fmt(n.kcal)} ${sign} ${fmt(Math.abs(m.adjustment))}</span><b>${fmt(planned)} kcal/day</b></div>`:''}
        <small>${fmt(n.kg,2)} kg · ${fmt(n.cm,2)} cm · Activity ×${n.factor}${delta==null?'':` · Goal ${delta>0?'+':''}${fmt(delta,2)} ${mass}`}</small>`:
        '<small>Choose the equation and activity, then check your age and units. Height range 100–250 cm. Weight range 25–500 kg.</small>';
      $('[data-apply]',form).disabled=planned==null;
      f.change.setCustomValidity(n && !f.change.disabled && planned==null?'Check the change and preview limits.':'');
    }
    form.addEventListener('input',update);
    form.addEventListener('change',update);
    update();
    $('[data-apply]',form).onclick=()=>{
      const m=measurements(), planned=plannedEnergy(estimate(m),m.adjustment);
      if(planned==null || !form.reportValidity()) return;
      targets.elements.kcal.value=planned;
      targets.elements.kcal.dispatchEvent(new Event('input',{bubbles:true}));
      mark(targets);
      modal.close();
    };
    submitForm(form,async()=>{
      const result=await api('profile','PUT',{...measurements(),revision});
      revision=result.revision;
      notify('Profile saved. Targets unchanged.');
      modal.close();
    });
    if(settings) $('.remove',form).onclick=()=>{
      openModal('Clear profile?',`<form><p>Remove your measurements and activity settings. Targets and diary entries stay unchanged.</p>
        ${errorArea}<button class="primary danger">Clear profile</button></form>`,()=>editor(targets,{settings,revision}));
      submitForm($('form',modal),async()=>{
        await api('profile','DELETE',{revision});
        modal.close();
        notify('Profile cleared');
      });
    };
  }
  function ratios(targets,active,apply) {
    const kcal=Number(targets.elements.kcal.value);
    if(kcal<1 || kcal>50000) return targets.elements.kcal.reportValidity();
    const existing=keys.map((key,i)=>Number(targets.elements[key].value)*(i===2?9:4));
    const total=existing.reduce((a,b)=>a+b,0);
    const ratios=active || existing.map(n=>Math.round(n*100/total));
    if(!active) ratios[2]=100-ratios[0]-ratios[1];
    openModal('Macro ratios',`<form class="ratios">
      <p>Split ${fmt(kcal,1)} kcal across your macros. ${active?'Your saved split stays in effect when calories change.':'Starting percentages reflect the current grams, rounded.'} Enter a total of 100%.</p>
      <div class="ratio-fields">${keys.map((key,i)=>`<label>${labels[key]} (%)<input type="number" required min="0.01" step="any" max="100" inputmode="decimal" name="${key}" value="${ratios[i]>0?ratios[i]:''}"></label>`).join('')}</div>
      <div aria-live="polite"></div>
      <small>Protein and total carbs use 4 kcal/g, fat uses 9 kcal/g. After Save targets, grams follow your calorie target until you switch to fixed grams.</small>
      ${errorArea}<button class="primary">Use ratios</button></form>`);
    const form=$('.ratios',modal);
    function preview() {
      const values=keys.map(k=>Number(form.elements[k].value));
      const grams=splitMacros(kcal,values);
      $('[aria-live]',form).innerHTML=grams ? `<div class="energy-preview">${keys.map((key,i)=>`<div><span>${labels[key]}</span><b>${fmt(grams[i],1)} g</b></div>`).join('')}</div>` :
        `<p>Total ${fmt(values.reduce((a,b)=>a+b,0),2)}%. Use 100% with 1–5,000 g per macro.</p>`;
      $('.primary',form).disabled=!grams;
      return grams;
    }
    form.oninput=preview;
    preview();
    submitForm(form,()=>{
      const grams=preview();
      if(!grams) return;
      apply(keys.map(k=>Number(form.elements[k].value)));
      modal.close();
    });
  }
  return {actions,bind};
}
