import {lb} from './shared.js';

const offset=t=>-new Date(t).getTimezoneOffset();
const dateField=t=>new Date(t+offset(t)*60000).toISOString().slice(0,16);
const dateTime=t=>new Date(t).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
const duration=ms=>{
  const s=Math.floor(Math.max(ms,0)/1000);
  return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':');
};

export function energyTools({$,modal,esc,icon,fmt,dateText,errorArea,notify,api,render,openModal,submitForm,day,diary}) {
  const kcal=n=>n==null?'—':fmt(n)+' kcal';
  const label=d=>dateText(d,{dateStyle:'medium'});
  const signed=n=>n==null?'—':(n>0?'+':'')+fmt(n);
  const line=(text,value)=>`<div class="row"><span>${text}</span><b>${value}</b></div>`;
  const link=(key,symbol,text,detail='')=>`<button type="button" class="energy-link" data-${key}>
    ${icon(symbol,19)}<span>${text}${detail?' <small>'+detail+'</small>':''}</span>${icon('chevron-right',17)}</button>`;
  function controls({energy:e,fasting}) {
    return `<div class="energy-strip card">
      <button data-energy>${icon('flame',17)}<span>Energy<small>${e.spent==null?'Set baseline':fmt(e.spent)+' spent'}</small></span></button>
      <button data-activity>${icon('trend',17)}<span>Activity<small>${e.extra==null?'Log kcal':'+'+fmt(e.extra)+' extra'}</small></span></button>
      <button data-fasting>${icon('clock-3',17)}<span>Fasting<small>${fasting?'Running':e.fastHours==null?'Timer':fmt(e.fastHours,1)+' h logged'}</small></span></button>
    </div>`;
  }
  const bind=(main,data)=>{
    $('[data-energy]',main).onclick=()=>open(data.day);
    $('[data-activity]',main).onclick=()=>open(data.day,'activity');
    $('[data-fasting]',main).onclick=()=>fasting();
  };
  async function open(date=day(),view='energy') {
    try {
      const data=await api('energy?day='+date);
      if(view==='activity') activity(data,date);
      else if(view==='adaptive') adaptive(data,date);
      else show(data,date);
    } catch(e){notify(e.message);}
  }
  async function saved(message,back) {
    modal.close();
    await render();
    if(back) await back();
    else notify(message);
  }
  function show(data,date) {
    const {days,estimate:a}=data;
    const {kcal:intake,energy:e,complete}=days.at(-1);
    const delta=e.balance;
    const source=e.source?e.source+' · '+label(e.from):'No dated baseline';
    const max=Math.max(1,e.spent||0,intake||0);
    const bar=(title,n,cls)=>`<div>${line(title,kcal(n))}<progress class="${cls}" max="${max}" value="${n??0}" aria-label="${title}"></progress></div>`;
    openModal('Energy balance',`<div class="energy-view">
      <div class="balance-hero"><div class="row">${label(date)} <small>${complete?'Complete':'Open day'}</small></div>
        <strong>${delta==null?'No comparison':kcal(Math.abs(delta))+(delta<0?' deficit':delta>0?' surplus':' difference')}</strong>
        <small>${intake==null?'Log intake to compare.':!complete?'Intake so far · may be incomplete':'Recorded intake minus estimated expenditure'}</small>
        ${bar('Intake',intake,'in-bar')}${bar('Estimated expenditure',e.spent,'out-bar')}
      </div>
      <div class="energy-lines"><h3>Where the estimate comes from</h3>
        <small>${source}${e.factor?' · Mifflin–St Jeor × '+e.factor:''}</small>
        ${line('Resting',kcal(e.resting))}${line('Usual activity',kcal(e.usual))}
        ${line('Baseline',kcal(e.baseline))}${line(e.replaced!=null?'Manual extra · excluded':'Extra activity',kcal(e.extra))}
        ${e.tracked!=null?line('Tracker active',kcal(e.tracked)):''}
        ${e.replaced!=null?line('Replaced usual activity',kcal(e.replaced)):''}
        <small>${e.baseline==null?'Save a profile in Targets, then choose it in settings. ':e.resting==null?'This older plan saved only a total. ':''}${e.included?'Already included · '+kcal(e.included)+'. ':''}${e.replaced!=null?'Tracker covers '+fmt(e.coverage*100,1)+'% of the day. Estimate = baseline − replaced activity + tracker active. Manual extra activity is excluded.':e.mode==='tracker'?'No usable tracker coverage. Using the dated baseline and manual extras.':e.mode==='adaptive'?'Adaptive target already includes activity. Device credit is off.':'Fixed estimate. Tracker readings are informational.'} Steps and workout sessions never add calories separately.</small>
      </div>
      <div class="energy-lines">${line('Daily target',kcal(e.budget))}
        ${line('Exercise credit · '+e.percent+'%',kcal(e.credit))}${line(e.remaining<0?'Over target':'Left to target',e.remaining==null?'—':kcal(Math.abs(e.remaining)))}
        <small>${e.reason?e.reason+'.':'Credit is included in the target.'} Credit never changes expenditure.</small>
      </div>
      ${link('policy','sliders-horizontal','Energy settings','Baseline & exercise credit')}
      ${link('activity','trend','Log activity',data.activity.length+' on this date')}
      ${link('adaptive','scale','Adaptive maintenance',a.complete+' / 28 complete food days')}
      <div class="energy-lines"><h3>Seven days · kcal</h3><div class="energy-week"><span>Date</span><span>In</span><span>Out</span><span>Balance</span></div>
        ${days.toReversed().map(d=>`<button class="energy-week" data-jump="${d.day}"><span>${dateText(d.day)}${d.complete?'':'*'}</span>
          <span>${d.kcal==null?'—':fmt(d.kcal)}</span><span>${d.energy.spent==null?'—':fmt(d.energy.spent)}</span><b>${signed(d.energy.balance)}</b></button>`).join('')}
        <small>* Open day. Negative values indicate an estimated deficit. See Trends for longer ranges.</small>
      </div></div>`);
    $('[data-policy]',modal).onclick=()=>settings(data,date);
    $('[data-activity]',modal).onclick=()=>activity(data,date);
    $('[data-adaptive]',modal).onclick=()=>adaptive(data,date);
    modal.querySelectorAll('[data-jump]').forEach(b=>b.onclick=()=>{modal.close();diary(b.dataset.jump);});
  }
  function settings(data,date) {
    const {snapshot:p,profileRevision,revision}=data;
    const e=data.days.at(-1).energy;
    openModal('Energy settings',`<form><p>From <b>${label(date)}</b> until the next dated setting. Later Goal Rate plans supply their own baseline.</p>
      <label>Baseline<select name="source"><option value="keep">Keep current · ${kcal(e.baseline)}</option>
        ${p?`<option value="profile">Use saved profile · ${kcal(p.baseline)}</option>`:''}
        <option value="off">Turn estimate off</option></select></label>
      <small>${p?'Using a profile saves a dated copy. Update it here after changing your profile.':'Save your details under Targets → Profile & energy first.'} <a href="#targets" data-targets>Open Targets</a></small>
      <label>Activity method<select name="mode"><option value="fixed">Fixed baseline + manual extras</option>
        <option value="tracker" ${e.mode==='tracker'?'selected':''}>Tracker-adjusted</option></select></label>
      <small>Tracker mode replaces usual activity over reported intervals. With tracker data, all manual extras are excluded. Only a positive difference can increase your budget. To estimate an all-in target choose Adaptive maintenance.</small>
      <label>Add to daily target<select name="percent">${[0,25,50,75,100].map(v=>`<option value="${v}" ${v===e.percent?'selected':''}>${v?v+'% of extra activity':'Off · keep my target'}</option>`).join('')}</select></label>
      <small>Only count activity beyond your baseline. Fixed day overrides, scheduled targets and adaptive maintenance always skip this credit. Ratio-based macros follow the new target.</small>
      ${errorArea}<button class="primary">Save energy settings</button></form>`,()=>show(data,date));
    $('[data-targets]',modal).onclick=()=>modal.close();
    submitForm($('form',modal),async f=>{
      await api('energy','PUT',{day:date,revision,profileRevision,source:f.get('source'),mode:f.get('mode'),percent:+f.get('percent')});
      await saved('',()=>open(date));
    });
  }
  function activity(data,date) {
    const list=items=>items.map(a=>`<button class="energy-link" data-edit-activity="${a.id}"><span>${esc(a.name)}
      <small>${label(a.day)} · ${a.extra?'Extra':'Already included'}</small></span><b>${kcal(a.kcal)}</b>${icon('pencil',16)}</button>`).join('');
    openModal('Activity',`<div class="energy-view"><div class="row"><h3>${label(date)}</h3><button class="primary" data-add>${icon('plus',17)} Add activity</button></div>
      <small>Log your own calorie estimate. Only extra activity increases expenditure.</small>
      ${list(data.activity)||'<p>No activity logged on this day.</p>'}
      ${link('policy','sliders-horizontal','Energy settings','Exercise credit · '+data.days.at(-1).energy.percent+'%')}
      ${data.recent.length?'<h3>Earlier activities</h3>'+list(data.recent):''}</div>`,()=>show(data,date));
    $('[data-policy]',modal).onclick=()=>settings(data,date);
    $('[data-add]',modal).onclick=()=>editor({});
    modal.querySelectorAll('[data-edit-activity]').forEach(b=>b.onclick=()=>editor([...data.activity,...data.recent].find(a=>a.id===+b.dataset.editActivity)));
    function editor(a) {
      const back=()=>activity(data,date);
      openModal(a.id?'Edit activity':'Add activity',`<form>
        <label>Activity<input name="name" required maxlength="80" placeholder="Evening walk" value="${esc(a.name??'')}"></label>
        <div class="fields"><label>Date<input type="date" name="day" required value="${a.day??date}"></label>
        <label>Energy (kcal)<input type="number" inputmode="numeric" name="kcal" min="1" max="20000" required value="${a.kcal??''}"></label></div>
        <label>How to count this<select name="extra"><option value="0">Already in usual activity</option>
          <option value="1" ${a.extra?'selected':''}>Extra · beyond my baseline</option></select></label>
        <small>Use only additional active calories for extra movement. Exclude resting calories and activity already in your usual estimate.</small>
        ${errorArea}<div class="actions">${a.id?'<button type="button" class="remove">Delete</button>':''}<button class="primary">Save activity</button></div></form>`,back);
      if(a.id) $('.remove',modal).onclick=()=>deleteItem('activity',a.name,'activity/'+a.id,data.revision,()=>editor(a),()=>open(date,'activity'));
      submitForm($('form',modal),async f=>{
        await api(a.id?'activity/'+a.id:'activity',a.id?'PUT':'POST',{revision:data.revision,name:f.get('name'),day:f.get('day'),kcal:+f.get('kcal'),extra:f.get('extra')==='1'});
        await saved('',()=>open(date,'activity'));
      });
    }
  }
  function deleteItem(kind,title,path,revision,back,after) {
    openModal('Delete '+kind+'?',`<form><p>${esc(title)}</p>${errorArea}<div class="actions"><button type="button" class="outline">Cancel</button>
      <button class="primary danger">Delete ${kind}</button></div></form>`,back);
    $('.outline',modal).onclick=back;
    submitForm($('form',modal),async()=>{await api(path,'DELETE',{revision});await saved('',after);});
  }
  function adaptive(data,date) {
    const {estimate:a,base,next,imperial}=data;
    const kg=imperial?lb:1,mass=imperial?'lb':'kg';
    openModal('Adaptive maintenance',`<form class="energy-view">
      <div class="balance-hero"><span>Four weeks before ${label(date)}</span>
        <strong>${a.error?'Review needed':kcal(a.kcal)+' / day'}</strong>
        <small>${a.from?label(a.from)+' – '+label(a.to):'Window unavailable'}</small>
        ${line('Complete food days',a.complete+' / 28')}${line('Weigh-ins by week',a.weeks.join(' · '))}
      </div>
      <div class="energy-lines">
        ${line('Saved profile estimate',kcal(a.profile))}
        ${a.intake==null?'':line('Mean daily intake',kcal(a.intake))+line('Weight trend',fmt(a.slope*7/kg,3)+' '+mass+'/week')+
          (a.error?'':line('Endpoint check',kcal(a.alternate)))}
        ${!a.error?line('Difference from profile',signed(a.kcal-a.profile)+' kcal'):''}
      </div>
      ${a.error?`<p>${a.error}</p>`:''}
      <details class="energy-method"><summary>How this works</summary>
        <p>We fit a straight line through measured weights by calendar day. The estimate is mean intake minus 7,700 times the daily change in kg. The endpoint check uses the first and last weeks’ average weights and measurement dates.</p>
        ${a.intake!=null?`<p>${fmt(a.intake,2)} − 7,700 × (${fmt(a.slope,5)} kg/day), using unrounded inputs.</p>`:''}
        <p>Review requires 28 complete food days, three or more readings per week and a suitable profile. We withhold suggestions for large swings, estimates outside profile limits or methods differing by over 200 kcal/day.</p>
      </details>
      <small>This rough estimate includes historical activity. Water shifts, missing food and changing routines can distort it. Seek professional advice if your diet needs supervision.</small>
      ${a.error?'<a class="outline" href="#targets" data-targets>Review profile and targets</a>':`
        <div class="energy-lines"><h3>Review base target</h3>
          ${line(label(date),kcal(base.kcal)+' → '+kcal(a.kcal))}
          <small>${next?'Until the next target on '+label(next)+'. ':''}Replaces any Goal Rate during this period. Scheduled targets still take priority. Exercise credit is paused. ${base.ratios?'Macro ratios rescale.':'Fixed grams stay the same.'} Expenditure uses the dated baseline, or a copy of the profile estimate if unset.</small>
        </div>
        <label class="active-check"><input type="checkbox" name="eligible" required>I’m 20–78, not pregnant or breastfeeding, and don’t need supervised nutrition care.</label>
        <label class="active-check"><input type="checkbox" name="reviewed" required>I reviewed the log and estimate and want to replace my base target.</label>
        ${errorArea}<button class="primary">Apply maintenance target</button>`}
      </form>`,()=>show(data,date));
    if(a.error) $('[data-targets]',modal).onclick=()=>modal.close();
    if(!a.error) submitForm($('form',modal),async f=>{
      await api('adaptive','POST',{day:date,revision:data.revision,stamp:data.stamp,kcal:a.kcal,eligible:f.has('eligible'),reviewed:f.has('reviewed')});
      await saved('Maintenance target saved');
    });
  }

  async function fasting() {
    try {showFasts(await api('fasts'));} catch(e){notify(e.message);}
  }
  function showFasts({items,revision,now}) {
    const active=items.find(f=>f.end==null),history=items.filter(f=>f.end!=null);
    openModal('Fasting',`<div class="energy-view">
      <form class="balance-hero fast-timer"><span>${active?'Elapsed time':'Timer stopped'}</span>
        <strong role="timer" aria-label="Elapsed time">${duration(active?now-active.start:0)}</strong>
        <small>${active?'Started '+dateTime(active.start):'Optional tracking · no duration goal'}</small>
        ${errorArea}<div class="row"><button class="primary">${active?'Stop timer':'Start timer'}</button>
          ${active?'<button type="button" class="outline" data-active>Edit start</button>':''}</div>
      </form>
      <div class="row"><h3>History</h3><button class="outline" data-past>${icon('plus',16)} Add past fast</button></div>
      <small>Times use this device’s time zone. Completed hours count on the local end date saved at the time.</small>
      ${history.map(f=>`<button class="energy-link fast-entry" data-fast="${f.id}"><span>${duration(f.end-f.start)}<small>${dateTime(f.start)}<br>${dateTime(f.end)} · ${dateField(f.end).slice(0,10)!==f.day?'saved '+label(f.day):'end'}</small></span>${icon('pencil',17)}</button>`).join('')||'<p>No completed intervals yet.</p>'}
      <button class="outline" data-refresh>Refresh history</button></div>`);
    let stamp=performance.now();
    const timer=$('[role=timer]',modal);
    let busy=false;
    const refresh=setInterval(async()=>{
      if(!timer.isConnected||!modal.open) {clearInterval(refresh);return;}
      if(document.hidden||busy) return;
      if(active) timer.textContent=duration(now+performance.now()-stamp-active.start);
      if(performance.now()-stamp>30000) {
        busy=true;
        try {
          const current=await api('fasts');
          if(modal.open&&timer.isConnected) {
            if(current.revision!==revision) showFasts(current);
            else {now=current.now;stamp=performance.now();}
          }
        } catch {clearInterval(refresh);if(timer.isConnected) $('.error',modal).textContent='Reconnect and refresh history.';}
        finally {busy=false;}
      }
    },1000);
    submitForm($('form',modal),async()=>{
      await api(active?'fasts/'+active.id:'fasts',active?'PUT':'POST',{revision,action:active?'stop':'start',offset:offset(Date.now())});
      await saved('',fasting);
    });
    $('[data-past]',modal).onclick=()=>editFast({},revision);
    $('[data-refresh]',modal).onclick=fasting;
    if(active) $('[data-active]',modal).onclick=()=>editFast(active,revision);
    modal.querySelectorAll('[data-fast]').forEach(b=>b.onclick=()=>editFast(items.find(f=>f.id===+b.dataset.fast),revision));
  }
  function editFast(f,revision) {
    const running=f.id&&f.end==null;
    const field=(key,text)=>`<label>${text}<input type="datetime-local" name="${key}" required value="${f[key]!=null?dateField(f[key]):''}"></label>`;
    openModal(f.id?'Edit fast':'Add past fast',`<form>${field('start','Start')}${running?'':field('end','End')}
      <small>Device local times · use the actual dates for overnight intervals. Times cannot overlap another fast.</small>
      ${errorArea}<div class="actions">${f.id?'<button class="remove" type="button">Delete</button>':''}<button class="primary">Save fast</button></div></form>`,fasting);
    if(f.id) $('.remove',modal).onclick=()=>deleteItem('fast',dateTime(f.start),'fasts/'+f.id,revision,()=>editFast(f,revision),fasting);
    submitForm($('form',modal),async fields=>{
      const read=key=>{
        const v=fields.get(key),t=Date.parse(v);
        if(!Number.isFinite(t)||dateField(t)!==v) throw Error('Choose a valid local time.');
        return f[key]!=null&&dateField(f[key])===v?f[key]:t;
      };
      const start=read('start'),end=running?null:read('end');
      await api(f.id?'fasts/'+f.id:'fasts',f.id?'PUT':'POST',{revision,action:'edit',start,end,offset:offset(end??start)});
      await saved('',fasting);
    });
  }
  return {controls,bind,open};
}
