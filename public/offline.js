// No login tokens, passwords or account labels are persisted in this page.
// The offline vault is independent of the online session and never auto-unlocks.
const $=s=>document.querySelector(s),root=$('#locker'),status=$('#status');
const esc=v=>String(v).replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const bytes=new TextEncoder(),decode=new TextDecoder(),random=n=>crypto.getRandomValues(new Uint8Array(n));
const date=()=>{const d=new Date();return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
let vault,key,slot,salt,version,idle,generation=0,working=false;
const database=new Promise((resolve,reject)=>{
  const req=indexedDB.open('dodiet-private-1',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('vaults');
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(Error('Enable private device storage to use this tool.'));
});
async function storage(id,write,expected) {
  const db=await database;
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('vaults',write===undefined?'readonly':'readwrite'),store=tx.objectStore('vaults'),req=store.get(id);
    req.onsuccess=()=>{
      if(write===undefined)return;
      if((req.result?.version??0)!==expected){tx.abort();return;}
      if(write===null)store.delete(id);else store.put(write,id);
    };
    tx.oncomplete=()=>resolve(req.result);
    tx.onabort=()=>reject(Error('Device storage changed or full. Unlock the saved copy again.'));
  });
}
const derive=async(password,salt)=>crypto.subtle.deriveKey(
  {name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},
  await crypto.subtle.importKey('raw',bytes.encode(password),'PBKDF2',false,['deriveKey']),
  {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
function guard(g) {if(g!==generation)throw Error('Locked');}
async function persist(g,next) {
  guard(g);
  const iv=random(12);
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes.encode(JSON.stringify(next)));
  guard(g);
  await storage(slot,{salt,iv,ciphertext,version:version+1},version);
  guard(g);vault=next;version++;
}
async function request(path,nonce,data) {
  const res=await fetch('/api/'+path,{method:data?'POST':'GET',headers:{'Content-Type':'application/json','X-DoDiet-Session':nonce||''},
    cache:'no-store',body:data?JSON.stringify(data):undefined});
  if(path==='sync'&&[400,409].includes(res.status))throw Object.assign(Error('Portion, group or food changed. Review the conflict before retrying.'),{conflict:true});
  if(!res.ok)throw Error('Session unavailable. Sign in to the linked account and retry.');
  return res.json();
}
async function session() {
  const s=await request('session');
  if(!s.signedIn)throw Error('Sign in to the online diary first.');
  const library=await request('locker',s.nonce);
  return {...library,nonce:s.nonce};
}
function run(fn) {
  return async e=>{
    e?.preventDefault();
    if(working)return;
    const g=generation;
    working=true;status.textContent='';
    try{await fn(g);}
    catch(err){if(g===generation)status.textContent=err instanceof TypeError?'Connection unavailable. Pending entries stay on this device.':err.message;}
    finally{if(g===generation)working=false;}
  };
}
function lock() {
  generation++;working=false;clearTimeout(idle);
  key=vault=slot=salt=version=null;
  $('#lock').hidden=true;status.textContent='';
  root.innerHTML=`<form><h1>Offline diary</h1>
    <p>Set up once while signed in. Each person should use a different slot and private passphrase. This encrypted copy stays in this browser. Clearing site data or forgetting this passphrase loses pending entries.</p>
    <label>Private slot<select name="slot">${Array.from({length:12},(_,i)=>`<option>${i+1}</option>`).join('')}</select></label>
    <label>Offline passphrase<input required type="password" autocomplete="off" minlength="12" maxlength="256" name="secret"></label>
    <small>Use 12 or more characters. Choose a separate passphrase from your sign-in password.</small>
    <button class="primary">Unlock offline diary</button>
    <details><summary>Set up this device</summary><p>Save up to 300 favorites, recent foods and recipes with their units and calories. No photos or diary history are stored here. Sync while unlocked with the linked member signed in.</p>
    <label>Repeat new passphrase<input type="password" name="confirm" autocomplete="new-password"></label>
    <button type="button" data-create class="outline wide">Create offline diary</button></details></form>`;
  const form=$('form');
  const unlock=create=>run(async g=>{
    if(!form.reportValidity())return;
    const id=form.elements.slot.value,pw=form.elements.secret.value;
    const old=await storage(id);
    if(create&&old)throw Error('This slot is already in use.');
    if(!create&&!old)throw Error('Choose an existing slot or set up this device.');
    if(create&&(pw.trim().length<12||form.elements.confirm.value!==pw))throw Error('Check the new passphrase and confirmation.');
    const s=old?.salt??random(16),k=await derive(pw,s);
    let payload;
    if(create) {
      const {nonce,...library}=await session();
      if(!('serviceWorker' in navigator))throw Error('Offline pages need service worker support.');
      await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const cache=await caches.open('dodiet-offline-09');
      if(!await cache.match('/offline.html'))throw Error('Reopen the online app once for offline installation.');
      payload={...library,queue:[]};
    } else {
      try{payload=JSON.parse(decode.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:old.iv},k,old.ciphertext)));}
      catch{throw Error('Check your slot and offline passphrase.');}
    }
    guard(g);
    slot=id;key=k;salt=s;version=old?.version??0;
    if(create)await persist(g,payload);
    else vault=payload;
    draw();resetIdle();
    if(vault.queue.length&&navigator.onLine)await sync(g);
  });
  form.onsubmit=unlock(false);$('[data-create]').onclick=unlock(true);
}
function draw(editing) {
  $('#lock').hidden=false;
  const entry=editing?.item;
  root.innerHTML=`<form><div class="row"><h2>Offline diary</h2><small>Slot ${slot}</small></div>
    <label>Search on device<input type="search" name="q"></label>
    <label>Food or recipe<select name="food" required></select></label>
    <div class="fields"><label>Amount<input type="number" name="amount" required step="any" min=".001" max="100000" inputmode="decimal"></label>
    <label>Unit<select name="unit" required></select></label></div>
    <label>Meal<select name="meal">${vault.groups.map(m=>`<option value="${m.id}" ${m.id===entry?.meal?'selected':''}>${esc(m.name)}</option>`).join('')}</select></label>
    <div class="fields"><label>Date<input type="date" name="day" required min="1900-01-01" max="2199-12-31" value="${entry?.day??date()}"></label>
    <label>Time<input name="time" type="time" value="${entry?.time??new Date().toTimeString().slice(0,5)}"></label></div>
    <output class="v-box"></output><button class="primary">${editing?'Save changes':'Queue entry'}</button>
    ${editing?'<button type="button" data-cancel>Cancel edit</button>':''}</form>
    <section class="v-stack"><h3>Pending · ${vault.queue.length}</h3>
    ${vault.queue.map(({item,name,label,attempted,conflict},i)=>`<div class="n-row"><span><b>${esc(name)}</b>
      <small>${item.day} · ${item.amount} ${esc(label)} · ${esc(vault.groups.find(m=>m.id===item.meal)?.name)}</small>
      ${conflict?'<small>Conflict · choose a current food and confirm the portion.</small>':attempted?'<small>Receipt pending · retry sync before editing</small>':''}</span>
      ${!attempted||conflict?`<button data-edit="${i}">Edit</button><button data-drop="${i}">Discard</button>`:''}</div>`).join('')}
    <button data-sync class="outline">Sync &amp; refresh foods</button>
    <small>Reconnect and sync here while signed in. Pending entries are excluded from server totals. This screen locks when hidden or after five minutes idle.</small>
    ${!vault.queue.length?'<button data-erase class="remove">Remove offline copy</button>':''}</section>`;
  const form=$('form'),f=form.elements,selected=()=>vault.foods.find(v=>v.id===f.food.value);
  function portion() {
    const food=selected(),unit=food?.units[f.unit.value],q=Number(f.amount.value);
    $('output').textContent=unit?Math.round(food.kcal*q*unit[1]/food.base)+' kcal':'No matching saved foods';
  }
  function change(first=false) {
    const v=selected(),prior=first&&entry?.foodId===v?.id;
    f.unit.innerHTML=v?v.units.map(([label],i)=>`<option value="${i}">${esc(label)}</option>`).join(''):'';
    if(v){
      const u=v.revision&&v.units.length>1?1:0;
      f.unit.value=prior?entry.unit:u;f.amount.value=prior?entry.amount:u||v.recipe?1:100;
    }
    portion();
  }
  function filter(first) {
    f.food.innerHTML=vault.foods.filter(v=>(v.name+' '+(v.localName??'')).toLowerCase().includes(f.q.value.toLowerCase())).map(v=>`<option value="${v.id}">${esc(v.name)}</option>`).join('');
    if(first&&entry)f.food.value=entry.foodId;
    change(first);
  }
  f.q.oninput=()=>filter(false);f.food.onchange=()=>change();f.amount.oninput=f.unit.onchange=portion;filter(true);
  if(editing)$('[data-cancel]').onclick=()=>draw();
  form.onsubmit=run(async g=>{
    const food=selected(),unit=+f.unit.value,amount=+f.amount.value;
    if(!food||!food.units[unit]||amount*food.units[unit][1]>100000)throw Error('Check the food and portion.');
    if(vault.queue.length>=100&&!editing)throw Error('Sync before adding more entries.');
    const item={foodId:food.id,foodRevision:food.revision,day:f.day.value,meal:f.meal.value,time:f.time.value||null,unit,amount};
    const row={item,token:crypto.randomUUID(),name:food.name,label:food.units[unit][0]};
    const queue=editing?vault.queue.map(v=>v===editing?row:v):[...vault.queue,row];
    await persist(g,{...vault,queue});draw();status.textContent='Saved on this device.';
    if(navigator.onLine)await sync(g);
  });
  root.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>{if(!working)draw(vault.queue[b.dataset.edit]);});
  root.querySelectorAll('[data-drop]').forEach(b=>b.onclick=run(async g=>{
    if(!confirm('Discard this pending entry?'))return;
    await persist(g,{...vault,queue:vault.queue.filter((v,i)=>i!==+b.dataset.drop)});draw();
  }));
  $('[data-sync]').onclick=run(sync);
  if($('[data-erase]'))$('[data-erase]').onclick=run(async()=>{
    if(confirm('Remove this device copy? Your online diary stays intact.')){await storage(slot,null,version);lock();}
  });
}
async function sync(g) {
  const {nonce,...library}=await session();
  guard(g);
  if(library.uid!==vault.uid)throw Error('Different family account. Nothing uploaded. Sign in to the linked account.');
  const queue=vault.queue;
  for(const row of queue) {
    guard(g);
    if(row.conflict)continue;
    row.attempted=true;
    await persist(g,vault);
    try{
      await request('sync',nonce,{uid:vault.uid,token:row.token,item:row.item});
      guard(g);
      await persist(g,{...vault,queue:vault.queue.filter(r=>r.token!==row.token)});
    }catch(e){
      guard(g);
      if(!e.conflict){draw();throw e;}
      row.conflict=true;await persist(g,vault);
    }
  }
  await persist(g,{...library,queue:vault.queue});draw();
  status.textContent=vault.queue.length?'Resolve pending conflicts and sync again.':'All entries synced.';
}
function resetIdle(){clearTimeout(idle);if(vault)idle=setTimeout(lock,300000);}
for(const event of ['pointerdown','keydown'])document.addEventListener(event,resetIdle);
document.addEventListener('visibilitychange',()=>{if(document.hidden)lock();});
window.addEventListener('pagehide',lock);
if(typeof BroadcastChannel==='function'){const channel=new BroadcastChannel('dodiet-signin');channel.onmessage=lock;}
window.addEventListener('online',()=>{if(vault&&!working&&!$('[data-cancel]'))run(sync)();});
$('#lock').onclick=lock;
lock();
