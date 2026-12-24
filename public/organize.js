import {alertNames,allTypes,reminders} from './well.js';
import {shift} from './shared.js';

export function organize(ui) {
  const {$,modal,esc,openModal,api,notify,submitForm,errorArea,mealOptions,mealName,today,render,showError}=ui;
  const pick=(id,label,selected)=>`<option value="${esc(id)}" ${selected?'selected':''}>${esc(label)}</option>`;
  const when=(name,t)=>`<input type="time" required name="${name}" value="${t}">`;
  const weekdays=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const label=(r,s)=>alertNames[r.kind]+(r.kind==='meal'?' · '+mealName(r.meal):r.kind==='water'?' · '+r.amount+' ml':r.kind==='measure'?' · '+allTypes(s).find(v=>v.id===r.metric)?.name:r.kind==='review'?' · '+weekdays[r.weekday]:'');
  let timer;
  const delivered=new Set();
  function stop(){clearInterval(timer);delivered.clear();$('#reminder-strip')?.replaceChildren();}
  function start() {
    stop();
    timer=setInterval(()=>{if(!document.hidden)void update();},60000);
  }
  async function update() {
    const strip=$('#reminder-strip');
    if(!strip)return;
    try{
      const s=await api('wellness');
      if(!s.alerts.length){strip.replaceChildren();return;}
      const day=today(),[data,rows]=await Promise.all([api('diary?day='+day),api('observations?from='+day+'&to='+day)]);
      if(!strip.isConnected)return;
      const due=reminders(s,data,new Date().toTimeString().slice(0,5),rows);
      strip.innerHTML=due.length?`<button>${due.map(r=>esc(label(r,s))).join(' · ')} →</button>`:'';
      if(!due.length)return;
      $('button',strip).onclick=()=>{if(ui.day()!==day)ui.diary(day);else setup();};
      const fresh=due.filter(r=>!delivered.has(day+JSON.stringify(r)));
      if(navigator.userAgent.includes('DoDietAndroid/1')||!fresh.length||!s.notifications||document.hidden||!('Notification' in window)||Notification.permission!=='granted')return;
      const reg=await navigator.serviceWorker.getRegistration();
      if(!reg||!strip.isConnected)return;
      for(const r of fresh)delivered.add(day+JSON.stringify(r));
      await reg.showNotification('DoDiet',{body:'Open your diary to review a reminder.',tag:'dodiet-reminders',icon:'/icon-192.png'});
    }catch{strip.replaceChildren();}
  }
  async function setup() {
    const native=navigator.userAgent.includes('DoDietAndroid/1');
    openModal('Reminders','<div class="reminders">Loading…</div>');
    const root=$('.reminders',modal);
    try {
      const s=await api('wellness');
      if(!root.isConnected)return;
      const alerts=s.alerts;
      root.innerHTML=`<form><p>Times follow this device. Reminders appear while DoDiet is open and on your next visit. Closed or sleeping apps cannot reliably notify you. Fast windows are reminders only.</p>
        <div class="fields"><label>Quiet from${when('a',s.quiet[0])}</label><label>Until${when('b',s.quiet[1])}</label></div>
        <small>Set equal times to disable quiet hours.</small>
        <div class="fields"><label>Fast starts${when('start',s.fast[0])}</label><label>Fast ends${when('end',s.fast[1])}</label></div>
        <div class="rule-rows"></div>
        <div class="v-box"><label>New reminder<select name="kind">${Object.entries(alertNames).map(([k,n])=>pick(k,n)).join('')}</select></label>
          <div class="fields"><label data-time>At${when('at','09:00')}</label><div data-params></div></div>
          <button type="button" class="outline wide" data-append>+ Add reminder</button></div>
        ${native?'<small>For background reminders, enable Send private reminders in Device → Sync settings. Allow notifications in Android. Online checks can be delayed.</small>':`<label class="active-check"><input type="checkbox" name="notifications" ${s.notifications?'checked':''}> Generic device notifications</label>
        <small>Only enable on your own device. This choice follows your account. Permission is local to each browser. Always check the in-app list.</small>`}
        ${errorArea}<button class="primary">Save reminders</button></form>`;
      const form=$('form',root),f=form.elements,rows=$('.rule-rows',root);
      function draw(){
        rows.innerHTML=alerts.map((r,i)=>`<div class="n-row"><span>${esc(label(r,s))}<small>${['start','end'].includes(r.kind)?'Follows window':r.time}</small></span>
          <button type="button" data-drop="${i}">Remove</button></div>`).join('')||'<small>No reminders scheduled.</small>';
        rows.querySelectorAll('button').forEach(b=>b.onclick=()=>{alerts.splice(+b.dataset.drop,1);draw();});
      }
      f.kind.onchange=()=>{
        const k=f.kind.value;
        $('[data-time]',root).hidden=['start','end'].includes(k);
        $('[data-params]',root).innerHTML=k==='meal'?`<label>Group<select name="meal">${mealOptions()}</select></label>`:
          k==='water'?'<label>Below (ml)<input name="amount" type="number" min="1" max="30000" placeholder="ml"></label>':
          k==='measure'?`<label>Metric<select name="metric">${allTypes(s).map(d=>pick(d.id,d.name)).join('')}</select></label>`:
          k==='review'?`<label>Day<select name="weekday">${weekdays.map((n,i)=>pick(i,n)).join('')}</select></label>`:'';
      };
      f.kind.onchange();draw();
      $('[data-append]',root).onclick=()=>{
        const kind=f.kind.value;
        if(!f.at.value||kind==='water'&&!(+f.amount.value>0)){$('.error',form).textContent='Choose a time and amount.';return;}
        const rule={kind,time:f.at.value};
        for(const key of ['meal','amount','metric','weekday'])if(f[key])rule[key]=['amount','weekday'].includes(key)?Number(f[key].value):f[key].value;
        alerts.push(rule);draw();
      };
      submitForm(form,async fields=>{
        const notifications=native?s.notifications:fields.has('notifications');
        if(!native&&notifications&&(!('Notification' in window)||!navigator.serviceWorker||await Notification.requestPermission()!=='granted'))
          throw Error('Device permission unavailable. Uncheck notifications to save in-app reminders.');
        await api('wellness','PUT',{revision:s.revision,alerts,notifications,quiet:[f.a.value,f.b.value],fast:[f.start.value,f.end.value]});
        modal.close();await update();notify('Reminders saved');
      });
    }catch(e){root.textContent=e.message;}
  }
  async function recovery() {
    openModal('Backup & recovery','<div class="recovery v-stack">Checking…</div>');
    const root=$('.recovery',modal),show=t=>t?esc(new Date(t).toLocaleString()):'No receipt yet';
    try {
      const s=await api('recovery');
      root.innerHTML=`<div class="v-box"><small>Latest off-server read-back</small><h3>${show(s.offsite)}</h3>
        <small>${!s.offsite?'Unconfirmed':Math.max(0,Math.floor((Date.now()-s.offsite)/3600000))+' h ago'} · ${s.automatic?'Schedules checked':'Check scheduler status'}</small></div>
        <h3>Last reported isolated restore</h3><p>${show(s.verified)} · schema ${s.schema}</p>
        <p>Off-server receipt time and tested restore time are separate. A missing timestamp means the host hasn’t supplied that check. Times are local.</p>
        <h3>Recover safely</h3><ol><li>Keep the current volume and encrypted archives intact. Locate the offline recovery key outside this app.</li>
        <li>Have the operator verify the archive checksum, decrypt on a trusted computer and restore to an empty private directory.</li>
        <li>Check all accounts, photos, dates and newer changes before a controlled switch. A restore can bring back older passwords, deleted records and photos.</li></ol>
        <small>All members share one encrypted database backup. There is no in-app restore or key download.</small>`;
    }catch(e){root.textContent=e.message;}
  }
  function importer() {
    openModal('Import Cronometer CSV',`<form class="csv">
      <p>Choose a servings or biometrics CSV. Only selected, validated rows are added. Existing entries and daily measurements stay intact.</p>
      <label>UTF-8 CSV · up to 1,000 rows<input type="file" accept=".csv,text/csv" required></label>
      <label>Date format<select name="format"><option value="iso">YYYY-MM-DD</option><option value="mdy">MM/DD/YYYY</option><option value="dmy">DD/MM/YYYY</option></select></label>
      <button type="button" data-preview class="outline">Preview file</button>
      <div class="csv-preview v-stack"></div>${errorArea}<button class="primary" hidden>Import selected</button></form>`);
    const form=$('.csv',modal),f=form.elements,file=$('input[type=file]',form),out=$('.csv-preview',form),save=$('.primary',form),preview=$('[data-preview]',form);
    form.onkeydown=e=>{if(e.key==='Enter'&&e.target.type==='search')e.preventDefault();};
    let request,result,version=0;
    const clear=()=>{version++;save.hidden=true;result=request=null;out.replaceChildren();};
    file.onchange=f.format.onchange=clear;
    async function review() {
      const seq=++version;result=null;save.hidden=true;preview.disabled=true;
      try {
        $('.error',form).textContent='';
        if(!request){
          const source=file.files[0];
          if(!source||source.size>1500000)throw Error('Choose a CSV smaller than 1.5 MB.');
          const text=new TextDecoder('utf-8',{fatal:true}).decode(await source.arrayBuffer());
          if(seq!==version)return;
          request={text,format:f.format.value,groups:Object.create(null),links:{}};
        }
        const data=await api('csv','POST',request);
        if(seq!==version)return;
        result=data;
        out.innerHTML=`<h3>${data.bio?'Biometric readings':'Food servings'} · ${data.rows.length} rows</h3>
          <small>${data.bio?'Measurements are separate readings. Empty times use noon.':'Map meal groups. Nutrition columns describe the exported portion. If missing, match a saved food and set the amount.'} Duplicate checks cover previous imports, not manually logged entries. Check dates, units and overlaps.</small>
          ${data.groups.map((name,i)=>`<label>${esc(name)}<select data-group="${i}"><option value="">Choose a group</option>${mealOptions(data.rows.find(r=>r.group===name)?.meal)}</select></label>`).join('')}
          <div class="mapping"></div><label class="active-check"><input type="checkbox" data-all> Select valid rows (${data.rows.filter(r=>!r.error).length})</label>
          <div class="csv-rows">${data.rows.map(r=>`<label class="n-row"><span><b>${esc(r.name)}</b><small>${esc([r.day,r.time,r.group,r.amount,r.detail].filter(Boolean).join(' · '))}</small>
            ${r.error?`<small>${esc(r.error)}</small>`:''}</span>
            ${data.unlinked.includes(r.i)?`<button type="button" data-link="${r.i}">Match</button>`:r.error?'':`<input type="checkbox" value="${r.i}" name="pick">`}</label>`).join('')}</div>`;
        out.querySelectorAll('[data-group]').forEach(select=>select.onchange=()=>{request.groups[data.groups[select.dataset.group]]=select.value;review();});
        $('[data-all]',out).onchange=e=>out.querySelectorAll('[name=pick]').forEach(b=>b.checked=e.target.checked);
        out.querySelectorAll('[data-link]').forEach(b=>b.onclick=()=>match(data.rows[b.dataset.link]));
        save.hidden=!data.rows.some(r=>!r.error);
      }catch(e){showError(e,form);}
      finally{preview.disabled=false;}
    }
    function match(r) {
      const root=$('.mapping',form);
      root.innerHTML=`<div class="v-box"><h3>${esc(r.name)} · ${esc(r.amount)}</h3>
        <input type="search" aria-label="Find match" maxlength="100" value="${esc(r.name)}"><div class="match-list"></div></div>`;
      const q=$('input',root),list=$('.match-list',root);
      let seq=0;
      q.oninput=async()=>{
        const n=++seq;
        try{
          const foods=await api('foods?q='+encodeURIComponent(q.value));
          if(n!==seq)return;
          list.innerHTML=foods.slice(0,8).map((v,i)=>`<button type="button" class="n-row" data-food="${i}">${esc(v.name)}</button>`).join('')||'<small>Search for another name.</small>';
          list.querySelectorAll('button').forEach(b=>b.onclick=()=>{
            const food=foods[b.dataset.food];
            list.innerHTML=`<b>${esc(food.name)}</b><div class="fields"><label>Amount<input type="number" min=".001" step="any" data-amount></label>
              <label>Unit<select>${food.units.map(([u],i)=>pick(i,u)).join('')}</select></label></div>
              <label class="active-check"><input type="checkbox" data-same> Match identical name and amount</label>
              <button type="button" class="outline">Use portion</button>`;
            $('button',list).onclick=()=>{
              const amount=Number($('[data-amount]',list).value);
              if(!(amount>=.001&&amount<=100000))return showError(Error('Check amount.'),form);
              for(const row of result.rows)if(row===r||$('[data-same]',list).checked&&row.name===r.name&&row.amount===r.amount)
                request.links[row.i]={foodId:food.id,foodRevision:food.revision,amount,unit:+$('select',list).value};
              review();
            };
          });
        }catch(e){showError(e,form);}
      };q.oninput();q.focus();
    }
    preview.onclick=review;
    submitForm(form,async fields=>{
      if(save.hidden||!result)return;
      const selected=fields.getAll('pick').map(Number);
      if(!selected.length)throw Error('Select at least one valid row.');
      const {count}=await api('csv','POST',{...request,ticket:result.ticket,selected});
      modal.close();await render();notify(count+' rows imported');
    });
  }
  return {start,stop,update,setup,importer,recovery};
}
