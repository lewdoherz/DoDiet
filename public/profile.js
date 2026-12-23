import { activities, estimate, splitMacros, lb, inch, labels } from './shared.js';

// All calculations run locally. The profile is saved separately from explicit targets.
export function profileTools({ $, modal, fmt, icon, errorArea, api, notify, openModal, submitForm }) {
  const keys=['protein','carbs','fat'];
  const actions=()=>`<div class="plan-actions target-actions">
    <button type="button" data-profile>${icon('user-round',18)} Profile &amp; energy</button>
    <button type="button" data-ratios>${icon('levels',18)} Macro ratios</button></div>
    <div role="status" class="pending-targets" hidden></div>`;
  function mark(targets) {
    const banner=$('.pending-targets',targets);
    banner.hidden=false;
    banner.textContent='Preview applied to this form. Check the numbers, then choose Save targets to update your diary.';
  }
  function bind(targets) {
    $('[data-ratios]',targets).onclick=()=>ratios(targets);
    $('[data-profile]',targets).onclick=async()=>{
      try {
        const record=await api('profile');
        if(targets.isConnected && !modal.open) editor(targets,record);
      } catch(e) {notify(e.message);}
    };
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
      <div class="energy-preview" aria-live="polite"></div>
      <details><summary>How this works</summary>
        <p>Mifflin–St Jeor resting energy (BMR estimate) = 10 × kg + 6.25 × cm − 5 × age, plus 5 for male or minus 161 for female. One inch is 2.54 cm and one pound is 0.45359237 kg.</p>
        <p>Maintenance multiplies unrounded resting energy by the activity factor. No exercise calories are added separately. This adult estimate may be inaccurate for you, including during pregnancy or nursing. It is not a prescribed intake.</p>
      </details>
      <small>A goal weight tracks your difference from that weight. It never sets a rate, deficit or surplus. You can enter your own calorie target.</small>
      ${errorArea}
      <button type="button" class="outline" data-apply>Use estimate in targets</button>
      <button class="primary" data-save>Save profile only</button>
      <small>Using an estimate fills the calorie field without saving your profile. Save your profile separately to reuse it.</small>
      ${settings?'<button type="button" class="remove">Clear profile</button>':''}
    </form>`);
    const form=$('.profile-editor',modal), f=form.elements;
    let units=p.units||'metric';
    f.units.value=units;
    f.sex.value=p.sex||'';
    f.activity.value=p.activity??'';
    function measurements() {
      const read=key=>f[key].value==='' ? null : Number(f[key].value);
      return {units,age:read('age'),height:read('height'),weight:read('weight'),goal:read('goal'),sex:f.sex.value,activity:read('activity')};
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
      const m=measurements(), n=estimate(m), delta=m.goal==null?null:m.goal-m.weight;
      const preview=$('.energy-preview',form);
      preview.innerHTML=n?`<div><span>Resting energy</span><b>${fmt(n.resting)} kcal</b></div>
        <div><span>Maintenance</span><b>${fmt(n.kcal)} kcal/day</b></div>
        <small>${fmt(n.kg,2)} kg · ${fmt(n.cm,2)} cm · Activity ×${n.factor}${delta==null?'':` · Goal ${delta>0?'+':''}${fmt(delta,2)} ${mass}`}</small>`:
        '<small>Choose the equation and activity, then check your age and units. Height range 100–250 cm. Weight range 25–500 kg.</small>';
      $('[data-apply]',form).disabled=!n;
    }
    form.addEventListener('input',update);
    form.addEventListener('change',update);
    update();
    $('[data-apply]',form).onclick=()=>{
      const n=estimate(measurements());
      if(!n || !form.reportValidity()) return;
      targets.elements.kcal.value=n.kcal;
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
  function ratios(targets) {
    const kcal=Number(targets.elements.kcal.value);
    if(!targets.elements.kcal.reportValidity()) return;
    const existing=keys.map((key,i)=>Number(targets.elements[key].value)*(i===2?9:4));
    const total=existing.reduce((a,b)=>a+b,0);
    const ratios=existing.map(n=>Math.round(n*100/total));
    ratios[2]=100-ratios[0]-ratios[1];
    openModal('Macro ratios',`<form class="ratios">
      <p>Split ${fmt(kcal,1)} kcal across your macros. Starting percentages reflect the current grams, rounded. Enter a total of 100%.</p>
      <div class="ratio-fields">${keys.map((key,i)=>`<label>${labels[key]} (%)<input type="number" required min="0.01" step="any" max="100" inputmode="decimal" name="${key}" value="${ratios[i]>0?ratios[i]:''}"></label>`).join('')}</div>
      <div aria-live="polite"></div>
      <small>Protein and total carbs use 4 kcal/g, fat uses 9 kcal/g. This fills fixed grams to the nearest 0.1 g. Later calorie changes leave them alone.</small>
      ${errorArea}<button class="primary">Use these grams</button></form>`);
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
      keys.forEach((key,i)=>{targets.elements[key].value=grams[i];});
      mark(targets);
      modal.close();
    });
  }
  return {actions,bind};
}
