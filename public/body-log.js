import {shift,validDay} from './shared.js';
import {body,unitFor} from './metrics.js';
import {allTypes,duration,chartKey} from './well.js';

// Chrome can add a new ICC profile even to a freshly drawn opaque canvas.
// Extract only its VP8 frame. Never send the original file or ancillary chunks.
function frame(url){
  if(!url.startsWith('data:image/webp;base64,'))return;
  const raw=atob(url.split(',')[1]);
  for(let at=12;at+8<=raw.length;){
    const n=[0,1,2,3].reduce((sum,i)=>sum+raw.charCodeAt(at+4+i)*256**i,0);
    const end=at+8+n+n%2;
    if(end>raw.length)return;
    if(raw.slice(at,at+4)==='VP8 '&&end-at+12<=98304){
      const size=end-at+4;
      return btoa('RIFF'+String.fromCharCode(size&255,(size>>8)&255,(size>>16)&255,0)+'WEBP'+raw.slice(at,end));
    }
    at=end;
  }
}

export function bodyLog(ui,explore) {
  const {$,esc,api,modal,openModal,submitForm,day,dateText,fmt,notify,errorArea,render,icon}=ui;
  const opt=(id,label,on)=>`<option value="${id}" ${on?'selected':''}>${esc(label)}</option>`;
  const dateInput=(key,d)=>`<input name="${key}" type="date" required min="1900-01-01" max="2199-12-31" value="${d}">`;
  const rating=(key,v,optional=false)=>`<select name="${key}" ${optional?'':'required'}><option value="">Choose</option>${[1,2,3,4,5].map(n=>opt(n,n+(n===1?' · low':n===5?' · high':''),v===n)).join('')}</select>`;
  const time=()=>new Date().toTimeString().slice(0,5);
  const safeFrom=(d,n)=>validDay(shift(d,-n))?shift(d,-n):'1900-01-01';
  const types=(s,id)=>allTypes(s).map(d=>opt(d.id,d.name+' · '+d.unit,d.id===id)).join('');
  const reading=(r,d)=>fmt(r.value,3)+(r.extra.diastolic?'/'+fmt(r.extra.diastolic,2):'')+' '+esc(d.unit);
  async function open(d=day(),choice='sleep',period=30) {
    openModal('Health log','<div class="health-log v-stack">Loading…</div>');
    const root=$('.health-log',modal);
    try {
      const [s,list]=await Promise.all([api('wellness'),api('observations?from='+safeFrom(d,period-1)+'&to='+d)]);
      if(!root.isConnected)return;
      const defs=allTypes(s),get=k=>defs.find(v=>v.id===k),today=list.filter(r=>r.day===d);
      root.innerHTML=`<div class="v-title"><span>${dateText(d,{weekday:'long',month:'short',day:'numeric'})}</span>
        <b>${today.length} readings</b></div><div class="v-actions"><button data-new-kind>+ My metric</button><button data-pics>Progress photos</button></div>
        <label>Track a metric<select name="track">${types(s,choice)}</select></label>
        <div class="v-actions"><button class="primary" data-add-reading>${icon('plus',16)} Add reading</button><button data-graph>Chart</button></div>
        <div class="well-tags">${['sleep','mood','pressure','pulse','steps','glucose'].map(k=>`<button data-preset="${k}">${esc(get(k).name)}</button>`).join('')}</div>
        <section class="reading-history"></section>
        <h3>On ${dateText(d)}</h3><div class="today-list"></div>`;
      const select=$('[name=track]',root),history=$('.reading-history',root);
      const rows=records=>records.toReversed().map(r=>`<button class="n-row" data-obs="${r.id}"><span><b>${esc(get(r.metric).name)}</b>
        <small>${dateText(r.day)} · ${r.extra.bedTime?r.extra.bedTime+' → ':''}${r.time}${r.extra.quality?' · quality '+r.extra.quality+'/5':''}</small>
        ${r.extra.note?`<small>${esc(r.extra.note)}</small>`:''}</span><b>${reading(r,get(r.metric))}</b>${icon('pencil',15)}</button>`).join('')||'<p>No readings here yet.</p>';
      $('.today-list',root).innerHTML=rows(today);
      function refresh() {
        const k=select.value,def=get(k),records=list.filter(r=>r.metric===k||k==='quality'&&r.extra.quality).map(r=>k==='quality'&&r.metric==='sleep'?{...r,metric:k,value:r.extra.quality}:r);
        const previous=records.at(-2),last=records.at(-1),change=previous?last.value-previous.value:null;
        history.innerHTML=`<div class="v-box"><div class="row"><strong>${esc(def.name)}</strong>
          <select aria-label="Reading history" name="span">${[7,30,90,365,3650].map(n=>opt(n,n+' days',period===n)).join('')}</select></div>
          <h2>${last?reading(last,def):'—'}</h2><small>${def.frequency} · ${records.length} observations${previous?' · '+(change>0?'+':'')+fmt(change,3)+(k==='pressure'?' systolic':'')+' vs previous':''}</small></div>
          <details><summary>History · ${records.length}</summary>${rows(records)}</details>`;
        $('[name=span]',history).onchange=e=>open(d,k,+e.target.value);
        root.querySelectorAll('[data-obs]').forEach(b=>b.onclick=()=>{
          const r=list.find(v=>v.id===+b.dataset.obs);edit(s,d,r.metric,r);
        });
      }
      select.onchange=refresh;refresh();
      $('[data-new-kind]',root).onclick=()=>custom(s,d);
      $('[data-pics]',root).onclick=()=>gallery(d);
      $('[data-add-reading]',root).onclick=()=>edit(s,d,select.value);
      $('[data-graph]',root).onclick=()=>{modal.close();explore(chartKey(select.value),d);};
      root.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>edit(s,d,b.dataset.preset));
    }catch(e){root.textContent=e.message;}
  }
  function custom(s,d) {
    openModal('New metric',`<form><label>Name<input name="name" required maxlength="48" placeholder="e.g. Focus"></label>
      <div class="fields"><label>Type<select name="type"><option value="number">Number</option><option value="rating">Rating 1–5</option><option value="count">Count</option><option value="toggle">Yes / No</option></select></label>
      <label>Unit<input name="unit" required maxlength="16" placeholder="e.g. min"></label></div>
      <label>Usual frequency<select name="frequency">${['daily','weekly','monthly','occasional'].map(v=>opt(v,v)).join('')}</select></label>
      <small>Frequency is a label. Counts sum within each day. Other readings use daily means. Use a new metric for a different unit.</small>
      ${errorArea}<button class="primary">Create metric</button></form>`,()=>open(d));
    const f=$('form',modal),unit=f.elements.unit;
    f.elements.type.onchange=e=>{
      unit.value=({rating:'/5',toggle:'0–1',count:'count'})[e.target.value]??'';
      unit.readOnly=['rating','toggle'].includes(e.target.value);
    };
    submitForm(f,async fields=>{
      const id='user'+(s.custom.length+1);
      const updated=await api('wellness','PUT',{revision:s.revision,custom:[...s.custom,{id,...Object.fromEntries(fields)}]});
      edit(updated,d,id);
    });
  }
  function edit(s,d,k,r) {
    const def=allTypes(s).find(v=>v.id===k),sleep=k==='sleep',goBack=()=>open(d,k);
    const input=(name,v)=>`<input type="number" step="any" name="${name}" required inputmode="decimal" value="${v??''}">`;
    openModal(r?'Edit reading':'Add reading',`<form><h3>${esc(def.name)} · ${esc(def.unit)}</h3>
      ${sleep?`<div class="fields"><label>Bed date${dateInput('bedDate',r?.extra.bedDate??safeFrom(d,1))}</label><label>Bedtime<input type="time" name="bedTime" required value="${r?.extra.bedTime??'23:00'}"></label></div>`:''}
      <div class="fields"><label>${sleep?'Wake date':'Date'}${dateInput('day',r?.day??d)}</label>
        <label>${sleep?'Wake time':'Time'}<input name="time" type="time" required value="${r?.time??(sleep?'07:00':time())}"></label></div>
      ${sleep?`<label>Sleep quality · optional${rating('quality',r?.extra.quality,true)}</label><output class="v-box"></output><small>Local clock hours assigned to wake date. For daylight saving transitions, check the duration.</small>`:
        def.type==='pressure'?`<div class="fields"><label>Systolic${input('value',r?.value)}</label><label>Diastolic${input('diastolic',r?.extra.diastolic)}</label></div>`:
        `<label>Reading${def.type==='rating'?rating('value',r?.value):def.type==='toggle'?`<select name="value">${opt(0,'No',!r?.value)+opt(1,'Yes',!!r?.value)}</select>`:input('value',r?.value)}</label>`}
      <label>Note · optional<input name="note" maxlength="300" value="${esc(r?.extra.note??'')}"></label>
      ${errorArea}<div class="actions">${r?'<button type="button" class="remove">Delete</button>':''}<button class="primary">Save reading</button></div></form>`,goBack);
    const form=$('form',modal);
    if(sleep){
      form.oninput=()=>{
        const f=form.elements,h=duration(f.day.value,f.time.value,f.bedDate.value,f.bedTime.value);
        $('output',form).textContent=h?Math.floor(h)+' h '+Math.round((h%1)*60)+' min':'Check the interval';
      };form.oninput();
    }
    const path='observations'+(r?'/'+r.id:'');
    if(r)$('.remove',form).onclick=()=>ui.confirmDelete('reading','Remove this reading?',path,r.revision,()=>edit(s,d,k,r));
    submitForm(form,async fields=>{
      const obj=Object.fromEntries(fields);
      for(const key of ['quality','value','diastolic'])obj[key]=obj[key]?Number(obj[key]):null;
      await api(path,r?'PUT':'POST',{...obj,metric:k,revision:r?.revision});
      await render();await open(obj.day,k);
    });
  }
  async function gallery(d=day(),selected=[]) {
    openModal('Progress photos',`<div class="gallery v-stack"><div class="fields"><label>Month<input type="month" name="month" value="${d.slice(0,7)}"></label>
      <button class="primary" data-upload>${icon('plus',16)} Photo</button></div>
      <small>Select two photos, even across months. Photos stay private to your account. Encrypted backups retain older copies until rotated.</small>
      <div class="gallery-picks"></div><div class="gallery-list"></div>${errorArea}</div>`);
    const root=$('.gallery',modal),list=$('.gallery-list',root),picks=$('.gallery-picks',root);
    try {
      const rows=await api('progress');
      if(!root.isConnected)return;
      const image=async img=>{
        try{const {image}=await api('progress/'+img.dataset.pic);if(img.isConnected)img.src='data:image/webp;base64,'+image;}
        catch(e){if(img.isConnected)img.alt='Image unavailable';}
      };
      function draw() {
        const month=$('[name=month]',root).value;
        const group=rows.filter(r=>r.day.startsWith(month));
        picks.innerHTML=selected.length?`<div class="v-actions"><button data-clear>Clear (${selected.length})</button><button data-view>${selected.length===2?'Compare photos':'View photo'}</button></div>`:'';
        if(selected.length){
          $('[data-clear]',picks).onclick=()=>{selected=[];draw();};
          $('[data-view]',picks).onclick=()=>compare(selected);
        }
        list.innerHTML=group.map(r=>`<button data-photo="${r.id}" aria-pressed="${selected.includes(r)}"><img data-pic="${r.id}" alt="${r.view} progress photo"><small>${dateText(r.day)} · ${r.view}</small></button>`).join('')||
          '<p>No photos this month. Use + Photo to add a private snapshot.</p>';
        list.querySelectorAll('img').forEach(image);
        list.querySelectorAll('button').forEach(b=>b.onclick=()=>{
          const r=rows.find(x=>x.id===+b.dataset.photo);
          if(selected.includes(r))selected=selected.filter(x=>x!==r);
          else selected=[...selected.slice(-1),r];
          draw();
        });
      }
      const compare=pair=>{
        openModal(pair.length===2?'Compare progress':'Photo details',`<div class="photo-pair">${pair.map(r=>`<section><img data-pic="${r.id}" alt="${r.view} progress">
          <b>${r.day} · ${r.view}</b>
          ${Object.entries(r.measurements).map(([k,n])=>`<p>${body[k][0]} · ${fmt(n,2)} ${body[k][1]}</p>`).join('')}
          <button class="remove" data-remove="${r.id}">Delete photo</button></section>`).join('')}</div>`,()=>gallery(d));
        modal.querySelectorAll('img').forEach(image);
        modal.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>ui.confirmDelete('photo',
          'Remove from the live gallery? Earlier encrypted backups retain their copies until rotation. Restoring one can bring this photo back.',
          'progress/'+b.dataset.remove,1,()=>compare(pair)));
      };
      $('[name=month]',root).onchange=e=>{if(/^(19|20|21)\d\d-\d\d$/.test(e.target.value)){d=e.target.value+'-01';draw();}};
      $('[data-upload]',root).onclick=()=>upload(d);
      draw();
    }catch(e){ui.showError(e,root);}
  }
  function upload(d) {
    openModal('New progress photo',`<form class="photo-editor">
      <div class="fields"><label>Date${dateInput('day',d)}</label><label>Angle<select name="view"><option>front</option><option>side</option><option>back</option></select></label></div>
      <label>Photo · JPEG, PNG or WebP, up to 8 MiB<input type="file" accept="image/jpeg,image/png,image/webp" required></label>
      <canvas aria-label="Cropped preview" hidden></canvas>
      <label>Crop top to exclude face <input type="range" min="0" max="75" value="0" name="crop"></label>
      <small>Check the preview. Only these pixels are encoded and uploaded after Save. Metadata and filenames are discarded. Limit 96 KiB per photo, 8 MiB per member, subject to backup capacity.</small>
      <details><summary>Attach measurements · optional</summary><small>Prefilled from this date. Editing here only changes the photo.</small><div class="fields">
        ${Object.entries(body).map(([k,[label,unit,min,max]])=>`<label>${label} (${unit})<input type="number" step="any" min="${min}" max="${max}" name="${k}"></label>`).join('')}</div></details>
      ${errorArea}<button class="primary">Save photo</button></form>`,()=>gallery(d));
    const f=$('form',modal),c=$('canvas',f),picker=$('input[type=file]',f);
    let bitmap,seq=0;
    const reset=()=>{bitmap?.close();bitmap=null;c.hidden=true;c.width=1;};
    const observer=new MutationObserver(()=>{if(!f.isConnected){observer.disconnect();reset();}});
    observer.observe(modal,{childList:true});
    modal.addEventListener('close',()=>{observer.disconnect();reset();},{once:true});
    f.elements.day.onchange=async()=>{
      const day=f.elements.day.value;
      if(!validDay(day))return;
      try {
        const {journal}=await api('diary?day='+day);
        if(f.elements.day.value===day)for(const k in body)f.elements[k].value=journal.details[k]??'';
      }catch(e){ui.showError(e,f);}
    };f.elements.day.onchange();
    function draw() {
      if(!bitmap)return;
      const {width:w,height:h}=bitmap,cut=Math.floor(h*Number(f.elements.crop.value)/100);
      const scale=Math.min(1,800/Math.max(w,h-cut));
      c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round((h-cut)*scale));
      const ctx=c.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
      ctx.drawImage(bitmap,0,cut,w,h-cut,0,0,c.width,c.height);c.hidden=false;
    }
    f.elements.crop.oninput=draw;
    picker.onchange=async()=>{
      const file=picker.files[0],request=++seq;reset();$('.error',f).textContent='';
      try {
        if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8*1024**2)throw Error();
        const image=await createImageBitmap(file);
        if(request!==seq||!f.isConnected||!modal.open){image.close();return;}
        if(image.width*image.height>48000000){image.close();throw Error();}
        bitmap=image;draw();
      }catch{$('.error',f).textContent='Choose a supported still image up to 8 MiB and 48 MP.';}
    };
    submitForm(f,async fields=>{
      if(!bitmap)throw Error('Choose a photo and check the preview first.');
      let image;
      for(const q of [.84,.70,.54,.38,.24]) {
        const url=c.toDataURL('image/webp',q);
        image=frame(url);if(image)break;
      }
      if(!image)throw Error('Could not fit a static WebP. Use a smaller photo in Chrome.');
      const measurements=Object.fromEntries(Object.keys(body).filter(k=>fields.get(k)!=='').map(k=>[k,Number(fields.get(k))]));
      await api('progress','POST',{image,view:fields.get('view'),day:fields.get('day'),measurements});
      reset();await gallery(fields.get('day'));
    });
  }
  return {open,gallery};
}
