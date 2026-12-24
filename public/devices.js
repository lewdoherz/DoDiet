import {unitFor} from './metrics.js';
import {extraMetrics} from './well.js';

const labels={body:'Body',manual:'Health log',csv:'CSV import',device:'Health Connect'};
export function mobileTools(ui){
  const {$,api,esc,fmt,notify,render,modal,openModal,errorArea,submitForm,day}=ui;
  const send=(op,data={})=>api('devices','POST',{op,...data});
  const stamp=t=>new Date(t).toLocaleString();
  async function devices(){
    openModal('Connected devices','<section class="devices v-stack">Checking devices…</section>');
    const root=$('.devices',modal);
    try {
      const data=await send('list');
      if(!root.isConnected)return;
      root.innerHTML=`<p>Only your account can pair a phone. Sign in to the same account in the Android app, then open its Device tab.</p>
        <button class="primary" data-code>Generate pairing code</button><div data-code-box hidden class="v-box"></div>
        <button class="outline" data-refresh>Check for requests</button>
        ${data.devices.map((v,i)=>`<div class="v-box"><h3>${esc(v.name)}</h3>
          ${v.state==='pending'?`<small>Check the confirmation number on your phone. Request expires ${esc(stamp(v.expires))}.</small>
            <form data-pending="${i}"><label>Phone confirmation number<input name="challenge" required inputmode="numeric" pattern="[0-9]{6}" autocomplete="off" maxlength="6"></label>
            ${errorArea}<button class="primary">Approve this phone</button></form>`:
          `<small>Imports · ${esc(v.settings.read.join(', ')||'Off')}<br>Exports · ${esc(v.settings.write.join(', ')||'Off')}<br>
           Source · ${esc(v.settings.source||'Health Connect')} · ${v.settings.days} days</small>
           <details><summary>Sync history</summary>${v.history.toReversed().map(h=>`<small>${esc(stamp(h.at))} · ${esc(h.action)}</small>`).join('')}</details>
           <button class="outline" data-purge="${i}">Clear imports and pause</button>`}
          <button class="remove" data-revoke="${i}">Revoke device</button></div>`).join('')||'<small>No paired phones or requests.</small>'}
        ${data.disconnected?'<button class="outline" data-detached>Remove readings from unlinked phones</button>':''}
        <small>Revoking stops future transfers. Clear imports first to remove this phone’s synced history. Device copies and earlier backups can remain. Changing your password invalidates device credentials.</small>`;
      if(data.disconnected)$('[data-detached]',root).onclick=()=>{
        openModal('Remove old imports?',`<form><p>Delete this member’s readings from all previously disconnected phones. Active devices and manual entries are kept. Summaries can change. Earlier backups and copies in Health Connect may remain.</p>${errorArea}<button class="primary danger">Remove old imports</button></form>`,devices);
        submitForm($('form',modal),async()=>{await send('clearDetached',{confirm:true,ticket:data.disconnected});await devices();});
      };
      $('[data-refresh]',root).onclick=devices;
      $('[data-code]',root).onclick=async e=>{
        e.target.disabled=true;
        try{
          const p=await send('issue');
          if(!root.isConnected)return;
          const box=$('[data-code-box]',root);box.hidden=false;
          box.innerHTML=`<strong>${esc(p.code)}</strong><small>One use · expires ${esc(stamp(p.expires))}. Enter in Device → Pair. Return here and check for requests. Older pending codes expire now.</small>`;
          root.querySelectorAll('[data-pending]').forEach(f=>f.parentElement.remove());
        }catch(e){notify(e.message);}
        finally{e.target.disabled=false;}
      };
      root.querySelectorAll('form').forEach(f=>submitForm(f,async fields=>{
        const {id,revision}=data.devices[f.dataset.pending];
        await send('approve',{id,revision,challenge:fields.get('challenge')});await devices();
      }));
      root.querySelectorAll('[data-revoke],[data-purge]').forEach(b=>b.onclick=()=>{
        const purge=b.dataset.purge!=null,{id,name,revision}=data.devices[b.dataset.revoke??b.dataset.purge];
        openModal(purge?'Clear imported data?':'Revoke device?',`<form><p>${esc(name)} · ${purge?
          'Remove this device’s readings across all dates and disable sync settings. This can change past summaries. Manual records and Health Connect stay intact.':
          'This phone will lose access to device sync. Imported data stays in DoDiet.'}</p>${errorArea}<button class="primary danger">${purge?'Clear imported history':'Revoke access'}</button></form>`,devices);
        submitForm($('form',modal),async()=>{await send(purge?'purge':'revoke',{id,revision,confirm:true});await devices();});
      });
    }catch(e){root.textContent=e.message;}
  }
  async function sources(date=day(),imperial=false){
    openModal('Readings & sources','<div class="readings v-stack">Loading readings…</div>');
    const root=$('.readings',modal);
    try{
      const r=await api('measurements?day='+date);
      if(!root.isConnected)return;
      const detail=(k,c)=>{
        const unit=unitFor(k,imperial);
        return !c?'—':fmt(c.value/unit.scale,2)+' '+unit.unit+' · '+labels[c.source]+(c.time?' '+c.time:'')+(c.origin?' · '+c.origin:'');
      };
      const series=extraMetrics({custom:[],pairs:[]});
      const order=[...r.order];
      root.innerHTML=`<form><h3>${date}</h3>
        <small>The selected values feed Trends and weight goal progress. Manual Body entries stay editable in Body. Missing choices fall back to the first available source.</small>
        ${['weight','bodyFat'].map(k=>`<label>${k==='weight'?'Weight':'Body fat'} · ${r.choices[k].length} readings
          <select name="${k}"><option value="">Automatic · ${esc(detail(k,r.selected?.[k]))}</option>
            ${r.choices[k].map(c=>`<option value="${esc(c.key)}" ${r.rule[k]===c.key?'selected':''}>${esc(detail(k,c))}</option>`).join('')}
          </select></label>`).join('')}
        <div><h3>Default order · all dates</h3><small>Within one source the last reading wins. Reordering can change historical comparisons.</small><div data-order></div></div>
        ${errorArea}<button class="primary">Save source choices</button></form>
        <h3>Health Connect · ${date}</h3>
        ${Object.entries(r.sensors).map(([k,v])=>{
          const [label,unit]=series['hc_'+k];
          return `<details><summary>${esc(label)} · ${v.total!=null?fmt(v.total,2)+' '+unit:v.rows.length+' records'}</summary>${k==='active'&&new Set(v.rows.map(p=>p.origin)).size>1?'<small>Multiple providers. Active calories are excluded from energy calculations. Select one source in Android and sync again.</small>':''}${v.rows.map(p=>{
            const clock=new Date(p.end+60000*p.offset).toISOString().slice(11,16);
            const stageNames=['Unknown','Awake','Asleep','Out of bed','Light','Deep','REM','Awake in bed'];
            const n=k==='sleep'?fmt(p.value,2)+' h session · includes awake time':k==='exercise'?fmt((p.end-p.start)/60000,1)+' min · type '+p.value:fmt(p.value,2)+(p.second?'/'+p.second:'')+' '+unit;
            return `<div class="v-box"><b>${clock} · ${esc(n)}</b><small>${esc(p.origin)}${p.samples?' · '+p.samples+' samples':''}</small>
              ${(p.stages??[]).map(([a,b,type])=>`<small>${stageNames[type]??'Stage '+type} · ${fmt((b-a)/60000,1)} min</small>`).join('')}</div>`;
          }).join('')}</details>`;
        }).join('')||'<small>No device readings on this date.</small>'}
        <h3>Selected readings · last 30 days</h3>
        ${r.history.map(x=>`<button class="n-row" data-date="${x.day}">${x.day}<span>${esc(detail('weight',x.weight))}<small>${esc(detail('bodyFat',x.bodyFat))}</small></span></button>`).join('')||'<small>No selected readings yet.</small>'}`;
      root.querySelectorAll('[data-date]').forEach(b=>b.onclick=()=>sources(b.dataset.date,imperial));
      const list=$('[data-order]',root);
      function draw(){
        list.innerHTML=order.map((k,i)=>`<div class="v-order"><span>${i+1} · ${labels[k]}</span>${i?`<button type="button" data-move="${i}" aria-label="Move ${labels[k]} up">↑</button>`:''}</div>`).join('');
        list.querySelectorAll('button').forEach(b=>b.onclick=()=>{const i=+b.dataset.move;order.splice(i-1,0,...order.splice(i,1));draw();});
      }
      draw();submitForm($('form',root),async f=>{
        await api('measurements','PUT',{day:date,version:r.version,revision:r.rule.revision,order,...Object.fromEntries(f)});
        modal.close();await render();notify('Source choices saved');
      });
    }catch(e){root.textContent=e.message;}
  }
  return {devices,sources};
}
