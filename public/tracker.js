import {body,unitFor} from './metrics.js';

export function tracker({$,modal,esc,icon,fmt,dateText,errorArea,notify,api,render,openModal,submitForm},history) {
  function controls({journal:{details},resolved,imperial}) {
    const d={...details,...resolved};
    const label=(k,fallback)=>{
      const {unit,scale}=unitFor(k,imperial);
      return d[k]==null?fallback:fmt(d[k]/scale,k==='water'&&!imperial?0:1)+' '+unit;
    };
    return `<section class="day-tools card" aria-label="Day tracking">
      <button data-track="water" aria-label="Water">${icon('water')}${label('water','Water')}</button>
      <button data-track="weight" aria-label="Body">${icon('scale')}${label('weight','Body')}</button>
      <button data-track="note" aria-label="Daily notes">${icon('note')}${d.note?'Edit note':'Notes'}</button>
      <button data-track="done" aria-pressed="${!!d.complete}" title="${d.complete?'Mark incomplete':'Mark complete'}">${icon('circle-check')}${d.complete?'Done':'Finish'}</button>
    </section>${d.note?`<button data-track="note" class="day-note card">${esc(d.note)}</button>`:''}`;
  }
  function bind(root,{day,journal:{revision,details},imperial}) {
    const save=async next=>{
      await api('journal','PUT',{day,revision,details:next});
      modal.close();
      await render();
    };
    root.querySelectorAll('[data-track]').forEach(b=>b.onclick=()=>{
      const kind=b.dataset.track;
      if(kind==='done') {
        const title=details.complete?'Mark incomplete':'Mark complete';
        openModal(title+'?',`<form><p>${dateText(day,{dateStyle:'full'})} will be ${details.complete?'excluded from':'included in'} complete-day reports. You can still edit this day.</p>
          ${errorArea}<button class="primary">${title}</button></form>`);
        return submitForm($('form',modal),()=>save({...details,complete:!details.complete}));
      }
      const water=kind==='water',note=kind==='note';
      const keys=water?['water']:note?[]:Object.keys(body);
      const title=note?'Daily notes':water?'Water':'Body measurements';
      openModal(title,`<form class="track-form">
        <div class="row"><b>${dateText(day,{dateStyle:'medium'})}</b>
        ${note?'':`<select name="units" aria-label="Measurement units"><option value="metric">${water?'ml':'kg / cm'}</option><option value="imperial">${water?'US fl oz':'lb / in'}</option></select>`}</div>
        ${note?`<label>Note<textarea rows="6" maxlength="2000" name="note" placeholder="Add context for this day…">${esc(details.note||'')}</textarea></label>`:
        `<div class="${water?'':'fields'}">${keys.map(k=>`<label><span></span><input type="number" inputmode="decimal" step="any" name="${k}"></label>`).join('')}</div>
         ${water?'<div class="add-water"></div>':''}
         <small>${water?'Add a drink above or enter the full daily total.':'One reading per day. Open Trends for history. Profile weight and targets stay unchanged.'} Clear a field to remove its value.</small>`}
         ${errorArea}<button class="primary">Save ${note?'note':water?'water':'measurements'}</button>
         ${note?'':`<button type="button" class="outline" data-history>${icon('trend',16)} View ${water?'water':'weight'} history</button>`}
      </form>`);
      const form=$('form',modal),f=form.elements,values={...details};
      let us=imperial;
      function update() {
        for(const k of keys) {
          const input=f[k],{name,unit,scale}=unitFor(k,us);
          input.previousElementSibling.textContent=(water?'Daily total':name)+' ('+unit+')';
          input.value=values[k]==null?'':+((values[k]/scale).toFixed(4));
          input.oninput=()=>{ values[k]=input.value===''?null:+(+input.value*scale).toFixed(6); };
        }
        if(water) {
          $('.add-water',form).innerHTML=(us?[4,8,16]:[150,250,500]).map(n=>
            `<button type="button" class="outline" data-add-water="${n}">+${n} ${us?'oz':'ml'}</button>`).join('');
          form.querySelectorAll('[data-add-water]').forEach(button=>button.onclick=()=>{
            values.water=+((values.water??0)+Number(button.dataset.addWater)*unitFor('water',us).scale).toFixed(6);
            update();
          });
        }
      }
      if(!note) {
        $('[data-history]',form).onclick=()=>{modal.close();history(kind,day);};
        f.units.value=us?'imperial':'metric';
        f.units.onchange=()=>{us=f.units.value==='imperial';update();};
        update();
      }
      submitForm(form,async fields=>{
        if(note) values.note=fields.get('note');
        for(const k of keys) if(values[k]==null) delete values[k];
        await save(values);
        notify(title+' saved');
      });
    });
  }
  return {controls,bind};
}
