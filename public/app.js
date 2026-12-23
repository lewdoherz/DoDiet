import { meals, labels, nutrients, micro, microKeys, groups, barcode, shift, monday, validDay, portion, sum } from './shared.js';
import { scanCamera } from './scanner.js';
import { planner } from './planner.js';
import { profileTools } from './profile.js';

const $ = (selector, root = document) => root.querySelector(selector);
const app = $('#app');
const modal = $('#modal');
const esc = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]));
const icon = (name, size = 20) => `<svg class="icon" width="${size}" height="${size}" aria-hidden="true"><use href="/icons.svg#${name}"></use></svg>`;
const logo = '<span class="brand"><img src="/mark.svg" width="36" height="36" alt="">DoDiet</span>';
const fmt = (n, decimals = 0) => n.toLocaleString('en-US', { maximumFractionDigits: decimals });
const display = (n, key) => n == null ? '—' : micro[key]
  ? (n>0 && n<0.001 ? '<0.001' : fmt(n,3))+' '+micro[key][1]
  : fmt(n, key === 'kcal' ? 0 : 1) + (key === 'kcal' ? ' kcal' : ' g');
const today = () => {
  const d = new Date();
  return [d.getFullYear(), ...[d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0'))].join('-');
};
const dateText = (day, options = {month:'short', day:'numeric'}) =>
  new Date(day + 'T12:00:00').toLocaleDateString('en-US', options);
const datePicker = (day, text) => `<label class="date-picker">${icon('calendar-days',18)}${text}${icon('chevron-down',16)}
  <input type="date" aria-label="Choose date" min="1900-01-01" max="2199-12-31" value="${day}" id="jump"></label>`;
const errorArea = '<div role="alert" class="error"></div>';
const pages = { diary: ['Diary','book-open'], foods: ['Foods','apple'], trends: ['Trends','chart-no-axes-column'], targets: ['Targets','target'] };
let date = today(), lastToday = date, page, signedIn = false, renderId = 0, toastTimer;
let trendDays = 7, metric = 'kcal';
const tools = { $, modal, esc, icon, fmt, display, dateText, today, errorArea, notify, showError, api, render,
  openModal, submitForm, confirmDelete, defaultMeal, portionText, microRows, logForm, day:()=>date,
  recipes:()=>{library={q:'',filter:'recipes'};return render();},
  diary:day=>{date=day;if(page==='diary')return render();location.hash='diary';} };
const plans=planner(tools);
const profile=profileTools(tools);
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    console.warn('DoDiet installation support is unavailable in this browser.');
  });
}
function notify(text) {
  clearTimeout(toastTimer);
  $('#toast').textContent = text;
  toastTimer = setTimeout(() => $('#toast').textContent = '', 2700);
}
function showError(err, root = document) {
  const box = $('.error', root);
  if (box) box.textContent = err.message;
  else notify(err.message);
}
async function api(path, method = 'GET', data) {
  const res = await fetch('/api/' + path, {
    method, headers: { 'Content-Type':'application/json' },
    body: data ? JSON.stringify(data) : undefined
  });
  const result = await res.json();
  if (res.status === 401 && signedIn) auth(false);
  if (!res.ok) throw new Error(result.error);
  return result;
}
function auth(setup) {
  signedIn = false;
  renderId++;
  modal.close();
  modal.innerHTML = '';
  library = {q:'',filter:'all'};
  document.title = 'DoDiet';
  app.innerHTML = `<main class="login"><section class="card">
    ${logo}
    <h1>${setup ? 'Set up your diary' : 'Welcome back'}</h1>
    <p>${setup ? 'Choose a password for your private diary on this computer.' : 'Sign in to your private food diary.'}</p>
    <form><label>Password<span class="password"><input type="password" required maxlength="256" ${setup ? 'minlength="12" autocomplete="new-password" placeholder="At least 12 characters"' : 'autocomplete="current-password"'} name="password">
    <button type="button" aria-label="Show password">${icon('eye')}</button></span></label>
    ${setup ? '<label>Confirm password<input name="confirm" type="password" autocomplete="new-password" required></label>' : ''}
    ${errorArea}<button class="primary wide">${setup ? 'Create diary' : 'Sign in'} ${icon('arrow-right',18)}</button></form>
    <small>${icon('lock-keyhole',14)} Single-user access</small>
  </section></main>`;
  const form = $('form', app);
  const pass = form.elements.password;
  const toggle = $('.password button');
  toggle.onclick = () => {
    const reveal = pass.type === 'password';
    pass.type = reveal ? 'text' : 'password';
    toggle.innerHTML = icon(reveal ? 'eye-off' : 'eye');
    toggle.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const submit = $('.primary', form);
    submit.disabled = true;
    try {
      if (setup && pass.value !== form.elements.confirm.value) throw new Error('The passwords don’t match.');
      await api(setup ? 'setup' : 'login', 'POST', { password: pass.value });
      enter();
    } catch (err) { showError(err, form); }
    finally { submit.disabled = false; }
  };
}
function enter() {
  signedIn = true;
  lastToday = date = today();
  app.innerHTML = `<header><div class="wrap bar">
    <a href="#diary" aria-label="DoDiet diary">${logo}</a>
    <div class="mobile-date"></div>
    <nav aria-label="Main">${Object.entries(pages).map(([key,[name,symbol]]) =>
      `<a href="#${key}">${icon(symbol)}${name}</a>`).join('')}
      <button id="quick-add" aria-label="Add food">${icon('plus',28)}</button></nav>
    <div class="account"><button class="user" aria-label="Account" aria-expanded="false">
      <span>${icon('user-round',19)}</span>${icon('chevron-down',16)}</button>
      <div class="menu card" hidden><button id="logout">${icon('log-out',18)} Sign out</button></div>
    </div></div></header><main class="wrap" id="content"></main>`;
  $('#quick-add').onclick = () => foodPicker(defaultMeal());
  $('.user').onclick = () => {
    $('.menu').hidden = !$('.menu').hidden;
    $('.user').setAttribute('aria-expanded', String(!$('.menu').hidden));
  };
  $('#logout').onclick = async () => {
    try { await api('logout', 'POST', {}); auth(false); }
    catch (err) { notify(err.message); }
  };
  render();
}
document.addEventListener('click', event => {
  if (signedIn && !event.target.closest('.account') && !$('.menu').hidden) $('.user').click();
});
window.addEventListener('hashchange', () => { if (signedIn) { modal.close(); render(); scrollTo(0, 0); } });
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
document.addEventListener('visibilitychange', () => {
  if (signedIn && !document.hidden && !modal.open && ['diary','trends'].includes(page)) {
    if (date === lastToday) date = today();
    lastToday = today();
    render();
  }
});

async function render() {
  const generation = ++renderId;
  const key = location.hash.slice(1);
  page = Object.hasOwn(pages, key) ? key : 'diary';
  document.title = pages[page][0] + ' · DoDiet';
  document.querySelectorAll('nav a').forEach(a => a.setAttribute('aria-current', a.hash === '#' + page ? 'page' : 'false'));
  const main = $('#content');
  $('.mobile-date').replaceChildren();
  const endpoint = {diary:'diary?day=' + date, trends:'trends?end=' + date + '&days=' + trendDays, targets:'targets'}[page];
  try {
    const data = endpoint ? await api(endpoint) : null;
    if (generation !== renderId) return;
    ({diary:renderDiary, foods:renderFoods, trends:renderTrends, targets:renderTargets})[page](main, data);
    if ($('#jump')) $('#jump').onchange = e => selectDate(e.target.value);
  } catch (err) {
    if (generation !== renderId) return;
    main.innerHTML = `<section class="card retry"><p>${esc(err.message)}</p><button class="outline">Try again</button></section>`;
    $('button', main).onclick = render;
  }
}
function selectDate(day) {
  if (!validDay(day)) return notify('Choose a year between 1900 and 2199.');
  date = day;
  render();
}
function defaultMeal() {
  const hour = new Date().getHours();
  return meals[hour < 11 ? 0 : hour < 16 ? 1 : hour < 21 ? 2 : 3];
}
function summary({totals, targets}) {
  const remaining = Math.round(targets.kcal - totals.kcal);
  const pct = Math.min(100, totals.kcal / targets.kcal * 100);
  const counters = [
    ['Consumed',totals.kcal,pct,'flame'],
    ['Target',targets.kcal,100,'target'],
    [remaining < 0 ? 'Over' : 'Remaining', Math.abs(remaining),100 - pct,'circle-check']
  ];
  return `<aside class="card summary">
    <div class="row"><h2>Daily summary</h2><a href="#targets" aria-label="Edit targets" title="Edit targets">${icon('sliders-horizontal',19)}</a></div>
    <div class="stats">
    <div class="energy">${counters.map(([label,value,fill,symbol]) =>
      `<div><div class="ring ${label.toLowerCase()}">
        <svg viewBox="0 0 140 140" aria-hidden="true">
          <circle cx="70" cy="70" r="63"/>
          <circle cx="70" cy="70" r="63" pathLength="100" stroke-dasharray="${fill} 100" stroke-linecap="${fill ? 'round' : 'butt'}"/>
        </svg>
        <div>${icon(symbol,16)}<strong>${fmt(value)}</strong><span>kcal</span></div>
      </div><b>${label}</b></div>`).join('')}</div>
    <div class="calories">
      <div class="ring ${remaining < 0 ? 'over' : ''}">
        <svg viewBox="0 0 140 140" aria-hidden="true">
          <circle cx="70" cy="70" r="63" />
          <circle cx="70" cy="70" r="63" pathLength="100" stroke-dasharray="${pct} 100" stroke-linecap="${pct ? 'round' : 'butt'}"/>
        </svg>
        <div>${icon('flame',23)}<strong>${fmt(Math.abs(remaining))}</strong><span>kcal ${remaining < 0 ? 'over' : 'left'}</span></div>
      </div>
      <div class="counters">${[['Eaten',totals.kcal],['Target',targets.kcal]].map(([name,n]) =>
        `<div><span>${name}</span><strong>${fmt(n)} <small>kcal</small></strong></div>`).join('')}</div>
    </div>
    <div class="macros"><h3>Macronutrients</h3>${nutrients.slice(1).map(key =>
      `<div class="macro ${key}"><div class="row"><strong>${labels[key]}</strong><span><b>${fmt(totals[key],1)}</b> / ${fmt(targets[key],1)} g</span></div>
        <progress aria-label="${labels[key]}" max="${targets[key]}" value="${totals[key]}"></progress></div>`).join('')}
    </div></div>
    <button class="open-micros" aria-label="Vitamins and minerals">${icon('levels',18)}
      Vitamins &amp; minerals <span>${Object.keys(totals.micros).length} of ${microKeys.length} ${totals.partial?'· partial':'reported'}</span>${icon('chevron-right',17)}</button>
  </aside>`;
}
function portionText(entry) {
  const { food, unit, amount } = entry;
  const [name, weight] = food.units[unit];
  const u=food.measure || 'g';
  return unit === 0 ? fmt(amount, 3) + ' '+u : `${fmt(amount,3)} ${name} · ${fmt(weight * amount, 2)} ${u}`;
}
function renderDiary(main, data) {
  const start = monday(date);
  const current = today();
  const mobileDate = $('.mobile-date');
  mobileDate.innerHTML = `<button aria-label="Previous day">${icon('chevron-left')}</button>
    <label class="date-picker">${date === current ? 'Today' : dateText(date, {month:'short',day:'numeric',year:'numeric'})}
    <input type="date" aria-label="Choose date" min="1900-01-01" max="2199-12-31" value="${date}"></label>
    <button aria-label="Next day">${icon('chevron-right')}</button>
    ${date !== current ? `<button class="return" aria-label="Today">${icon('rotate-ccw',17)}</button>` : ''}`;
  $('input',mobileDate).onchange = e => selectDate(e.target.value);
  $('button:first-child',mobileDate).onclick = () => selectDate(shift(date,-1));
  $('button:nth-child(3)',mobileDate).onclick = () => selectDate(shift(date,1));
  if ($('.return',mobileDate)) $('.return',mobileDate).onclick = () => selectDate(today());
  const icons = ['sunrise','sun','moon-star','apple'];
  main.innerHTML = `<div class="heading">
    <h1>Food diary</h1>
    <div class="date-tools">${datePicker(date, dateText(date,{month:'long', year:'numeric'}))}
    <button class="outline" id="today">Today</button></div>
    <button class="primary" id="add">${icon('plus')} Add food</button>
    </div>
    <section class="week card" aria-label="Week">
    <button data-day="${shift(date,-7)}" aria-label="Previous week">${icon('chevron-left')}</button>
    ${Array.from({length:7}, (_, i) => {
      const day = shift(start,i);
      return `<button data-day="${day}" class="day ${day === current ? 'current' : ''} ${data.logged.includes(day) ? 'logged' : ''}"
      aria-label="${dateText(day,{dateStyle:'full'})}" aria-pressed="${date===day}">
        <span>${dateText(day,{weekday:'short'})}</span>${Number(day.slice(-2))}</button>`;
    }).join('')}
    <button data-day="${shift(date,7)}" aria-label="Next week">${icon('chevron-right')}</button>
    </section>
    <div class="dashboard">${summary(data)}
    <div class="meals">${plans.actions(false)}${meals.map((name,i) => {
      const entries = data.entries.filter(e => e.meal === name);
      return `<section class="meal card">
        <div class="meal-header">
          <span class="tile ${name}">${icon(icons[i],24)}</span>
          <div><h2>${name}</h2><span class="muted">${display(sum(entries).kcal, 'kcal')}</span></div>
          <button data-add="${name}" aria-label="Add food to ${name}" title="Add food to ${name}">${icon('plus',22)}</button>
        </div>
        ${plans.dueRows(data.due,name)}
        ${entries.map(e => `<button class="entry" data-entry="${e.id}" aria-label="Edit ${esc(e.food.name)}">
          <span><b>${esc(e.food.name)}</b><small>${esc(portionText(e))}</small></span>
          <span>${display(portion(e.food,e.amount,e.unit).kcal,'kcal')}</span>${icon('pencil',16)}</button>`).join('')}
        </section>`;
    }).join('')}</div>
    </div>`;
  $('#today').onclick = () => selectDate(today());
  plans.bind(main,data);
  $('#add').onclick = () => foodPicker(defaultMeal());
  $('.open-micros').onclick = () => showMicros(data);
  main.querySelectorAll('[data-day]').forEach(b => b.onclick = () => selectDate(b.dataset.day));
  main.querySelectorAll('[data-add]').forEach(b => b.onclick = () => foodPicker(b.dataset.add));
  main.querySelectorAll('[data-entry]').forEach(b => b.onclick = () => {
    const entry = data.entries.find(e => e.id === Number(b.dataset.entry));
    logForm(entry.food, entry.meal, entry);
  });
}
let releaseCamera;
function stopCamera() {
  releaseCamera?.();
  releaseCamera=null;
}
modal.addEventListener('close',()=>{
  if(!modal.open) {
    stopCamera();
    modal.replaceChildren();
  }
});
function openModal(title, content, back) {
  stopCamera();
  modal.innerHTML = `<div class="modal-heading">${back ? `<button aria-label="Back">${icon('arrow-left')}</button>` : ''}
    <h2 id="modal-title" tabindex="-1">${title}</h2><button aria-label="Close">${icon('x')}</button></div>
    <div class="modal-body">${content}</div>`;
  if (back) $('[aria-label="Back"]', modal).onclick = back;
  $('[aria-label="Close"]', modal).onclick = () => modal.close();
  if (!modal.open) modal.showModal();
  else $('#modal-title',modal).focus({preventScroll:true});
  modal.scrollTop = 0;
}
function submitForm(form, save) {
  const details=$('.nutrient-fields',form);
  if(details) {
    const count=$('summary small',details);
    const unit=count.textContent.split(' ').at(-1);
    details.addEventListener('input',()=>{
      const filled=Array.from(details.querySelectorAll('input')).filter(input=>input.value!=='');
      count.textContent=filled.length+' '+unit;
    });
    details.addEventListener('invalid',()=>{details.open=true;},true);
  }
  form.onsubmit = async event => {
    event.preventDefault();
    const button = $('.primary', form);
    if (button.disabled) return;
    button.disabled = true;
    $('.error', form).textContent = '';
    try { await save(new FormData(form)); }
    catch (err) { showError(err, form); }
    finally { button.disabled = false; }
  };
}
function confirmDelete(label, details, path, revision, back) {
  openModal('Delete ' + label + '?', `<p>${esc(details)}</p><form>${errorArea}
    <div class="actions"><button type="button" class="outline">Cancel</button><button class="primary danger">Delete ${label}</button></div></form>`);
  $('.outline',modal).onclick = back;
  submitForm($('form',modal), async () => {
    await api(path,'DELETE',{ revision });
    modal.close();
    await render();
    notify('Deleted');
  });
}

const searchBox = () => `<div class="food-search"><div class="search-field">${icon('search',20)}
  <input type="search" aria-label="Search foods" placeholder="Search foods…" maxlength="100"></div>
  <button class="scan-launch" aria-label="Scan barcode" title="Scan or enter a barcode">${icon('barcode',22)} Scan</button></div>
  <div class="tabs food-tabs">${[['all','All foods'],['recent','Recent'],['custom','My foods'],['recipes','Recipes']].map(([key,label]) =>
    `<button data-filter="${key}">${label}</button>`).join('')}</div>
  <div class="results" aria-live="polite"></div>`;
let library = { q:'', filter:'all' };
function bindSearch(root, state, meal) {
  $('.scan-launch',root).onclick=()=>scanForm(meal,state);
  const input = $('input',root);
  input.value = state.q;
  const results = $('.results',root);
  const tabs = root.querySelectorAll('[data-filter]');
  let request = 0, timer;
  async function update() {
    const seq = ++request;
    if (meal) $('.new-food',root).innerHTML=icon('plus',18)+(state.filter==='recipes'?' New recipe':' Create custom food');
    tabs.forEach(b => b.setAttribute('aria-pressed',String(b.dataset.filter === state.filter)));
    const params = new URLSearchParams(state);
    try {
      const list = await api('foods?' + params);
      if (seq !== request || !results.isConnected) return;
      const heading = state.q ? 'Search results' : { recent:'Recently logged',custom:'Custom foods',recipes:'My recipes',all:'Suggested foods' }[state.filter];
      results.innerHTML = `<h3>${heading}</h3>` + (list.length ? list.map((food,i) =>
        `<div class="food-result"><button data-index="${i}">
          <span><b>${esc(food.name)}</b><small>${food.recipe ? plans.recipeLabel(food) :
            `${food.source ? 'Open Food Facts · ' : food.revision ? 'Custom · ' : ''}${fmt(food.kcal)} kcal per ${fmt(food.base,2)} ${food.measure || 'g'}`}</small></span>
          ${icon('chevron-right',18)}</button>
          ${!meal && food.revision ? `<button data-edit="${i}" aria-label="Edit ${esc(food.name)}">${icon('pencil',18)}</button>` : ''}</div>`).join('') :
        `<p>${state.q ? 'No matching foods. Try another name or create a custom food.' :
          state.filter === 'recent' ? 'Recently logged foods will appear here.' : state.filter === 'recipes' ? 'Choose New recipe in Foods to save your first recipe.' : 'Create a custom food to save nutrition from a label.'}</p>`);
      results.querySelectorAll('[data-index]').forEach(b => b.onclick = () => logForm(list[b.dataset.index], meal || defaultMeal(), null, meal ? () => foodPicker(meal,state) : null));
      results.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
        const food=list[b.dataset.edit];
        if(food.recipe) plans.editRecipe(food);
        else customForm(food);
      });
    } catch (err) { if (seq === request) results.textContent = err.message; }
  }
  input.oninput = () => {
    state.q = input.value;
    clearTimeout(timer);
    request++;
    timer = setTimeout(update, 140);
  };
  tabs.forEach(b => b.onclick = () => { state.filter = b.dataset.filter; update(); });
  update();
  if (meal) input.focus();
}
function foodPicker(meal, state = { q:'',filter:'all' }) {
  openModal('Add food', `<div class="picker">
    ${searchBox()}<button class="new-food">${icon('plus',18)} Create custom food</button></div>`);
  $('.new-food',modal).onclick = () => state.filter==='recipes'
    ? plans.newRecipe(meal,()=>foodPicker(meal,state)) : customForm(null, meal, state);
  bindSearch($('.picker',modal), state, meal);
}
function renderFoods(main) {
  main.innerHTML = `<div class="heading"><h1>Foods</h1><button class="primary" id="create">${icon('plus')} New food</button></div>
    ${plans.actions(true)}
    <section class="card panel">${searchBox()}<p class="source">USDA FoodData Central, SR Legacy (2018). Packaged data from ${credit()}.</p></section>`;
  $('#create').onclick = () => customForm();
  plans.bind(main);
  bindSearch($('.panel'), library);
}
function nutrientFields(data, targets = false) {
  return `<div class="fields">${nutrients.map(k =>
    `<label>${labels[k]} (${k === 'kcal' ? 'kcal' : 'g'})<input name="${k}" type="number" step="any" min="${targets ? 1 : 0}" max="${targets ? (k === 'kcal' ? 50000 : 5000) : 100000}" inputmode="decimal" value="${data?.[k] ?? ''}" required></label>`).join('')}</div>`;
}

function credit(code) {
  const url=code ? 'https://world.openfoodfacts.org/product/'+encodeURIComponent(code) : 'https://world.openfoodfacts.org/';
  return `<a href="${url}" target="_blank" rel="noopener noreferrer">Open Food Facts</a> · <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener noreferrer">ODbL</a>`;
}
function scanForm(meal,state) {
  const back=meal ? ()=>foodPicker(meal,state) : null;
  openModal('Scan barcode',`<form class="scan-form">
    <div class="viewfinder"><video muted playsinline aria-label="Barcode camera"></video><span></span></div>
    <div class="scan-status"><p role="status">Starting the rear camera…</p>
    <button class="outline" type="button" id="restart" hidden>Restart camera</button></div>
    <label>Barcode number<input name="digits" type="text" maxlength="32" autocomplete="off" placeholder="Enter the digits under the bars" inputmode="numeric" required></label>
    <label class="compact-code" hidden>Format<select name="format"><option value="">EAN-8</option><option value="upc_e">UPC-E (compressed)</option></select></label>
    <small>Video stays on your device. DoDiet checks your saved foods first.</small>
    ${errorArea}<button class="primary">Check barcode</button>
  </form>`,back);
  const form=$('.scan-form',modal), video=$('video',form), digits=form.elements.digits;
  const status=$('[role=status]',form), restart=$('#restart',form), frame=$('.viewfinder',form);
  const active=()=>modal.open && form.isConnected;
  function pause() {
    stopCamera();
    frame.hidden=true;
    restart.hidden=false;
  }
  function begin() {
    stopCamera();
    restart.hidden=true;
    frame.hidden=false;
    status.textContent='Starting camera…';
    releaseCamera=scanCamera(video,(message,done)=>{
      if (!active()) return;
      status.textContent=message;
      if(done) {frame.hidden=true;restart.hidden=false;}
    },code=>{
      if(!active()) return;
      digits.value=code;
      form.elements.format.value='';
      form.requestSubmit();
    });
  }
  restart.onclick=begin;
  digits.oninput=()=>{
    pause();
    status.textContent='Include all digits, even initial zeros.';
    const short=/^[01]\d{7}$/.test(digits.value.replace(/[ -]/g,''));
    $('.compact-code',form).hidden=!short;
    if(!short) form.elements.format.value='';
  };
  submitForm(form,async fields=>{
    const code=barcode(fields.get('digits'),fields.get('format'));
    if(!code) throw new Error('Check all 8, 12, 13 or 14 digits, including the last check digit.');
    pause();
    status.textContent='Checking My foods…';
    digits.readOnly=true;
    restart.hidden=true;
    try {
      const result=await api('barcode','POST',{code});
      if(!active()) return;
      if(result.kind==='saved') return logForm(result.food,meal||defaultMeal(),null,back);
      lookupForm(code,meal,state);
    } catch {
      status.textContent='Couldn’t check My foods.';
      throw new Error('Check your connection and try again.');
    } finally {digits.readOnly=false;restart.hidden=false;}
  });
  begin();
}

function lookupForm(code,meal,state) {
  const back=()=>scanForm(meal,state);
  openModal('Find a product',`<form class="lookup">
    <div class="code-tag">${icon('barcode',26)} ${code}</div>
    <h3>Not in My foods</h3>
    <p>Search ${credit()}? Only this barcode goes to their database. Your diary and camera images stay private.</p>
    <p role="status"></p>${errorArea}
    <button class="primary">Search Open Food Facts</button>
    <button class="outline" type="button">Enter label myself</button>
  </form>`,back);
  const form=$('.lookup',modal);
  const enter=product=>customForm(null,meal||defaultMeal(),state,product,()=>lookupForm(code,meal,state));
  $('.outline',form).onclick=()=>enter({barcode:code});
  submitForm(form,async()=>{
    const status=$('[role=status]',form);
    status.textContent='Looking up the product…';
    try {
      const result=await api('barcode','POST',{code,external:true});
      if (!modal.open || !form.isConnected) return;
      if(result.kind==='saved') return logForm(result.food,meal||defaultMeal(),null,meal?()=>foodPicker(meal,state):null);
      if(result.kind==='label') return enter(result.food);
      $('h3',form).textContent='No product found';
      status.textContent='You can save the label for next time or scan another package.';
      $('.primary',form).hidden=true;
    } catch(err) {
      status.textContent='';
      throw new Error(err instanceof TypeError ? 'Check your connection or enter the label.' : err.message);
    }
  });
}

function microFields(data,goals=false) {
  const reported=Object.keys(data?.micros || {}).length;
  return `<details class="nutrient-fields"><summary>Vitamins &amp; minerals <small>${reported} ${goals?'set':'reported'}</small></summary>
    <p>${goals?'Set only the goals you want to track. Clear a field to remove a goal.':'Enter amounts per serving. Leave missing data blank. Use 0 only when the label reports zero.'}</p>
    ${Object.entries(groups).map(([group,keys])=>`<fieldset><legend>${group}</legend><div class="fields">
      ${keys.map(key=>`<label>${labels[key]} (${micro[key][1]})<input type="number" step="any" min="${goals?'0.000001':'0'}" max="100000000" inputmode="decimal" name="micro-${key}" placeholder="—" value="${data?.micros?.[key]??''}"></label>`).join('')}
    </div></fieldset>`).join('')}</details>`;
}
function showMicros({totals,targets,entries,day}) {
  const goals=targets.micros;
  openModal('Vitamins &amp; minerals',`<div class="micro-detail">
    <div class="row"><strong>${dateText(day,{weekday:'short',month:'short',day:'numeric'})}</strong>
      <a href="#targets">${icon('sliders-horizontal',16)} Edit targets</a></div>
    <p>${entries.length ? 'A fraction shows how many entries reported a value. Partial means some recipe ingredients lack data. A dash means no data.' : 'No entries on this day. Log a food to see the amounts it reports.'}</p>
    ${microRows(totals.micros,totals.reported,entries.length,goals,totals.partial)}
  </div>`);
  $('a[href="#targets"]',modal).onclick=()=>{expandGoals=true;modal.close();};
}
function microRows(values,counts,total,goals={},incomplete={}) {
  return Object.entries(groups).map(([heading,keys])=>`<section class="micro-group"><h3>${heading}</h3>
    ${keys.map(key=>{
      const n=values[key], g=goals[key], partial=counts && n!=null && counts[key]<total;
      const percent=g && n!=null ? Math.round(n/g*100) : null;
      return `<div class="micro-item" data-micro="${key}">
        <div class="row"><span>${labels[key]}${incomplete[key]?'<small> partial</small>':partial?` <small title="Partial data">${counts[key]}/${total}</small>`:''}</span>
        <strong>${n==null?'<span aria-label="Not reported">—</span>':esc(display(n,key))}${g?` <small>/ ${esc(display(g,key))}</small>`:''}</strong></div>
        ${percent!==null?`<div class="goal-bar"><progress aria-label="${labels[key]} goal" max="${g}" value="${n}"></progress><small>${percent}%</small></div>`:''}</div>`;
    }).join('')}</section>`).join('');
}

let expandGoals=false;
const valuesFrom = fields => ({
  ...Object.fromEntries(nutrients.map(k => [k,Number(fields.get(k))])),
  micros:Object.fromEntries(microKeys.flatMap(k=>{
    const v=fields.get('micro-'+k);
    return v==null || v==='' ? [] : [[k,Number(v)]];
  }))
});
function customForm(food,meal,state,draft,previous) {
  const back=previous || (meal ? ()=>foodPicker(meal,state) : null);
  const item=food||draft;
  openModal(food?'Edit custom food':draft?.source?'Review product':'New custom food',
    `<form class="food-editor">
    ${item?.source?`<div class="label-note">${credit(item.source)}<p>Check the name, serving, units and amounts against your package before saving.</p></div>`:''}
    <label>Food name<input name="name" maxlength="100" required value="${esc(item?.name || (!draft && state?.q) || '')}"></label>
    <label>Barcode (optional)<input name="barcode" type="text" maxlength="32" inputmode="numeric" autocomplete="off" value="${esc(item?.barcode || '')}"></label>
    <div class="portion-fields"><label>Serving size<input type="number" name="base" value="${item?.base??100}" step="any" inputmode="decimal" min="0.1" max="10000" required></label>
    <label>Unit<select name="measure"><option value="g">Grams (g)</option><option value="ml" ${item?.measure==='ml'?'selected':''}>Milliliters (ml)</option></select></label></div>
    <p>Enter the amounts for one serving at this size. Fill any missing calories and macros from the label.</p>
    ${nutrientFields(item)}
    ${microFields(item)}
    ${food ? '<p>Changes only apply to future entries.</p>' : ''}
    ${errorArea}<div class="actions">${food && !meal ? `<button type="button" class="remove">${icon('trash-2',17)} Delete</button>` : ''}
    <button class="primary">${meal ? 'Save & choose portion' : 'Save food'}</button></div></form>`, back);
  const path = food ? 'foods/' + food.id.slice(1) : 'foods';
  if (food && !meal) $('.remove',modal).onclick = () => confirmDelete('food', 'Remove ' + food.name + ' from My foods? Existing entries will stay in your diary.', path, food.revision, () => customForm(food));
  submitForm($('form',modal), async fields => {
    const saved = await api(path, food ? 'PUT' : 'POST', {
      name:fields.get('name'), base:Number(fields.get('base')), ...valuesFrom(fields), revision:food?.revision,
      barcode:fields.get('barcode').trim(),measure:fields.get('measure'),source:item?.source
    });
    if (meal) {
      if(page==='foods') render();
      return logForm(saved, meal, null, state ? ()=>foodPicker(meal,state) : null);
    }
    modal.close();
    library = { q:'',filter:'custom' };
    await render();
    notify('Food saved');
  });
}
function logForm(food, meal, entry, back) {
  const measure=food.measure||'g';
  const defaultUnit = food.revision && food.units.length>1 ? 1 : 0;
  const unit = entry?.unit ?? defaultUnit;
  const amount = entry?.amount ?? (unit || food.recipe ? 1 : 100);
  openModal(entry ? 'Edit entry' : 'Log food', `<form>
    <div class="food-title"><h3>${esc(food.name)}</h3>
    <small>${food.recipe ? plans.recipeLabel(food) : food.source ? credit(food.source) : food.revision ? 'Custom food' : 'USDA · ' + esc(food.description)}${food.barcode?' · '+esc(food.barcode):''}</small>
    ${!entry && food.revision?`<button type="button" class="edit-label">Edit ${food.recipe?'recipe':'label'}</button>`:''}</div>
    <div class="portion-fields"><label>Amount<input name="amount" type="number" step="any" inputmode="decimal" min="0.001" max="100000" value="${amount}" required></label>
    <label>Unit<select name="unit">${food.units.map(([label, grams],i) =>
      `<option value="${i}" ${i===unit ? 'selected' : ''}>${i === 0 ? (measure==='serving'?'Serving':measure==='ml'?'Milliliters (ml)':'Grams (g)') : esc(label) + ' (' + fmt(grams, 3) + ' '+measure+')'}</option>`).join('')}</select></label></div>
    <div><div class="nutrition" aria-live="polite"></div><small class="portion-weight"></small></div>
    <details class="portion-micro"><summary>Vitamins &amp; minerals <small>${Object.keys(food.micros||{}).length} reported</small></summary>
    <p>${food.recipe?'Partial totals include only ingredients with data. A dash means no data.':food.micros?'A dash means the value was not reported.':'This earlier entry was saved before micronutrient tracking.'}</p><div class="portion-list"></div></details>
    <div class="fields"><label>Meal<select name="meal">${meals.map(m => `<option ${m===meal?'selected':''}>${m}</option>`).join('')}</select></label>
    <label>Date<input type="date" name="day" min="1900-01-01" max="2199-12-31" value="${entry?.day || date}" required></label></div>
    ${errorArea}<div class="actions">${entry ? `<button type="button" class="remove">${icon('trash-2',17)} Delete</button>` : ''}
    <button class="primary">${entry ? 'Save changes' : 'Add to diary'}</button></div></form>`, back);
  const form = $('form',modal);
  const inputs = form.elements;
  if($('.edit-label',form)) $('.edit-label',form).onclick=()=>food.recipe
    ? plans.editRecipe(food,inputs.meal.value,back) : customForm(food,inputs.meal.value,null,null,()=>logForm(food,meal,null,back));
  function update() {
    const n = portion(food, Number(inputs.amount.value), Number(inputs.unit.value));
    $('.portion-weight',form).textContent = food.recipe && food.yieldG
      ? fmt(n.grams,3)+' g · '+fmt(n.grams*food.servings/food.yieldG,3)+' serving'+(n.grams*food.servings/food.yieldG===1?'':'s')
      : inputs.unit.value === '0' ? '' : 'Portion · ' + fmt(n.grams,3) + ' '+measure;
    $('.portion-list',form).innerHTML=microRows(n.micros,null,null,{},Object.fromEntries((food.partial||[]).map(k=>[k,true])));
    $('.nutrition',form).innerHTML = nutrients.map(k =>
      `<div><small>${labels[k]}</small><b>${display(n[k],k)}</b></div>`).join('');
  }
  let amountEdited = false;
  inputs.amount.oninput = () => { amountEdited = true; update(); };
  inputs.unit.onchange = () => {
    if (food.recipe && food.yieldG) {
      const oldWeight = food.units[Number(inputs.unit.dataset.previous??unit)][1];
      inputs.amount.value=Number((Number(inputs.amount.value)*oldWeight/food.units[Number(inputs.unit.value)][1]).toFixed(8));
      inputs.unit.dataset.previous=inputs.unit.value;
    } else if (!amountEdited) inputs.amount.value = inputs.unit.value === '0' ? '100' : '1';
    update();
  };
  update();
  const path = entry ? 'entries/' + entry.id : 'entries';
  if (entry) $('.remove',modal).onclick = () => confirmDelete('entry', 'Remove ' + food.name + ' from ' + meal.toLowerCase() + '?', path, entry.revision, () => logForm(food,meal,entry));
  submitForm(form, async fields => {
    const day = fields.get('day');
    await api(path, entry ? 'PUT' : 'POST', {
      day, meal: fields.get('meal'), amount: Number(fields.get('amount')), unit: Number(fields.get('unit')),
      foodId: food.id, foodRevision: food.revision, revision: entry?.revision
    });
    date = day;
    modal.close();
    if (page === 'diary') await render();
    else location.hash = 'diary';
    notify(entry ? 'Entry updated' : 'Added to ' + fields.get('meal').toLowerCase());
  });
}
function renderTargets(main, targets) {
  main.innerHTML = `<div class="heading"><h1>Daily targets</h1></div>
    <section class="card panel"><form><h2>Calories & macronutrients</h2>
      <p>Set your own daily goals. The starting values are examples. Trends use your current targets for all dates.</p>
      ${profile.actions()}${nutrientFields(targets,true)}${microFields(targets,true)}${errorArea}
      <div class="actions"><a href="#diary" class="outline">Back to diary</a><button class="primary">Save targets</button></div>
    </form></section>`;
  const currentSplit=profile.bind($('form',main),targets.ratios);
  if(expandGoals) {
    expandGoals=false;
    const group=$('.nutrient-fields',main);
    group.open=true;
    group.scrollIntoView();
  }
  submitForm($('form', main), async fields => {
    await api('targets','PUT',{...valuesFrom(fields),ratios:currentSplit(),previous:targets});
    notify('Daily targets saved');
    location.hash = 'diary';
  });
}

function renderTrends(main, { days, targets }) {

  const isMicro=!!micro[metric];
  const logged = days.filter(d=>d.count);
  const value=d=>isMicro ? d.micros[metric] : d[metric];
  const goal=isMicro ? targets.micros[metric] : targets[metric];
  const partial=d=>isMicro && value(d)!=null && (d.reported[metric]<d.count || d.partial?.[metric]);
  const known=logged.filter(d=>value(d)!=null);
  const average=known.reduce((s,d)=>s+value(d),0)/known.length;
  const max=Math.max(goal||0, ...days.map(d=>value(d)||0)) * 1.12 || 1;
  const col = 100 / days.length;
  const target = 100 - (goal||0) / max * 100;
  const totalLabel=d=>!d.count?'No entries':value(d)==null?'Unreported':display(value(d),metric)+(partial(d)?' · partial':'');
  const options=keys=>keys.map(k=>`<option value="${k}" ${metric===k?'selected':''}>${labels[k]}</option>`).join('');
  main.innerHTML = `<div class="heading"><h1>Trends</h1>
    ${datePicker(date,'Ending ' + dateText(date,{month:'short',day:'numeric',year:'numeric'}))}</div>
    <section class="card panel trends">
      <div class="row"><div class="tabs">${[7,30].map(n => `<button aria-pressed="${n===trendDays}" data-count="${n}">${n} days</button>`).join('')}</div>
      <select aria-label="Metric">${options(nutrients)}${Object.entries(groups).map(([name,keys])=>`<optgroup label="${name}">${options(keys)}</optgroup>`).join('')}</select></div>
      <div class="row chart-heading"><div><small>${isMicro?'Average per reporting day':'Average per logged day'}</small>
        <h2>${known.length ? esc(display(average,metric)) : logged.length?'No values reported':'No entries yet'}</h2></div>
        <div class="legend">${goal?'Target '+esc(display(goal,metric)):'No target set'}</div></div>
      <svg class="chart ${metric}" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Daily ${labels[metric]}">
        ${days.map((d,i) => `<rect class="${partial(d)?'partial':''}" x="${col*(i+0.2)}" y="${100-(value(d)||0)/max*100}" height="${(value(d)||0)/max*100}" width="${col*0.6}"><title>${dateText(d.day)} · ${esc(totalLabel(d))}</title></rect>`).join('')}
        ${goal?`<line x1="0" x2="100" y1="${target}" y2="${target}" vector-effect="non-scaling-stroke" />`:''}
      </svg>
      <div class="row axis">${(trendDays===7 ? days : [days[0],days[9],days[19],days[29]]).map(d => `<span>${dateText(d.day,trendDays===7?{weekday:'short'}:undefined)}</span>`).join('')}</div>
      <p>${logged.length} of ${days.length} days logged. ${isMicro?`${known.length} reported ${labels[metric]}. The average includes partial totals (lighter bars) and excludes unreported days.`:'Days without entries are excluded from the average.'}</p>
      <h3>Daily totals</h3>
      ${[...days].reverse().map(d => `<button class="row trend-day" data-jump="${d.day}">${dateText(d.day,{weekday:'short',month:'short',day:'numeric'})}
        <span>${d.count ? esc(totalLabel(d)) : '—'} ${icon('chevron-right',16)}</span></button>`).join('')}
    </section>`;
  $('select',main).onchange = e => { metric = e.target.value; renderTrends(main,{days,targets}); };
  main.querySelectorAll('[data-count]').forEach(b => b.onclick = () => { trendDays = Number(b.dataset.count); render(); });
  main.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => {
    if (!validDay(b.dataset.jump)) return;
    date = b.dataset.jump; location.hash = 'diary';
  });
}
async function start() {
  try {
    const session = await api('session');
    if (session.signedIn) enter();
    else auth(session.setup);
  } catch {
    app.innerHTML = '<main class="login"><section class="card retry"><p>Can’t reach your diary.</p><button class="primary">Try again</button></section></main>';
    $('button',app).onclick = start;
  }
}
start();
