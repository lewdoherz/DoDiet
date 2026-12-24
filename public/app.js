import {mobileTools} from './devices.js';
import {bodyLog} from './body-log.js';
import {lab} from './lab.js';
import {organize} from './organize.js';
import {details} from './details.js';
import {quickTools} from './quick.js';
import {defaults,mealName as groupLabel,defaultPortion} from './nutrition.js';
import { meals, labels, nutrients, micro, microKeys, groups, barcode, shift, monday, validDay, portion, sum } from './shared.js';
import { goalTools } from './goals.js';
import { household } from './household.js';
import { tracker } from './tracker.js';
import {energyTools} from './energy.js';
import { insights } from './insights.js';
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

let identity;
const changes=typeof BroadcastChannel==='function'?new BroadcastChannel('dodiet-signin'):null;
if(changes) changes.onmessage=()=>{if(signedIn) auth(false);};
let prefs=defaults;
const mealName=id=>groupLabel(prefs.groups,id);
const mealOptions=selected=>prefs.groups.map(({id,name})=>`<option value="${id}" ${id===selected?'selected':''}>${esc(name)}</option>`).join('');
const holdToast=()=>{clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').textContent='',15000);};
const tools = { prefs:()=>prefs,mealName,mealOptions,holdToast,download,customForm, $, modal, esc, icon, fmt, display, dateText, today, errorArea, notify, showError, api, render,
  openModal, submitForm, confirmDelete, defaultMeal, portionText, microRows, logForm, day:()=>date,
  recipes:()=>{library={q:'',filter:'recipes'};return render();},
  diary:day=>{date=day;if(page==='diary')return render();location.hash='diary';} };
const mobile=mobileTools(tools);
const family=household(tools);
const goalUI=goalTools(tools);
const plans=planner(tools);
const quick=quickTools(tools,plans);
const nutritionView=details(tools,goalUI,()=>{expandGoals=true;modal.close();});
const energy=energyTools(tools);
const reports=insights({...tools,energy});
const automation=organize(tools),healthLog=bodyLog(tools,reports.history),research=lab(tools,reports.history);
const track=tracker(tools,reports.history);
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
async function download(link) {
  if(navigator.userAgent.includes('DoDietAndroid/1')){location.assign(link.href);return;}
  try {
    const active=identity;
    const response=await fetch(link.href,{headers:{'X-DoDiet-Session':active.nonce}});
    if(response.status===401) auth(false);
    if(!response.ok) throw new Error('Could not export. Sign in and try again.');
    const blob=await response.blob();
    if(identity!==active) return;
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);
    a.download=response.headers.get('Content-Disposition').split('"')[1];
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  } catch(e){notify(e.message);}
}
async function api(path, method = 'GET', data) {
  const active=identity;
  const res = await fetch('/api/' + path, {
    method, headers: { 'X-DoDiet-Session':active?.nonce||'', 'Content-Type':'application/json' },
    body: data ? JSON.stringify(data) : undefined
  });
  const result = await res.json();
  if(active!==identity) throw new Error('Account changed.');
  if (res.status === 401 && signedIn) auth(false);
  if (!res.ok) throw new Error(result.error);
  return result;
}
function auth(setup) {
  automation.stop();reports.clear();
  identity=null;prefs=defaults;
  stopCamera();
  $('#toast').textContent='';
  signedIn=false;
  renderId++;
  modal.close();
  modal.innerHTML='';
  library={q:'',filter:'all'};
  document.title='DoDiet';
  family.login(app,logo,setup?'setup':'login',result=>{
    changes?.postMessage('change');
    enter(result);
  });
}
function enter({nonce,username,admin}) {
  identity={nonce,username,admin};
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
      <div class="menu card" hidden><strong>${esc(username)}</strong>
        ${admin?'<button id="family">Family accounts</button><button id="recovery">Backup status</button>':''}
        <button id="devices">Connected devices</button><button id="reminders">Reminders</button><button id="offline">Offline diary</button><button id="import">Import CSV</button>
        <button id="security">Password &amp; recovery</button><button id="logout">${icon('log-out',18)} Sign out</button></div>
    </div></div></header><div class="wrap" role="status" id="reminder-strip"></div><main class="wrap" id="content"></main>`;
  $('#quick-add').onclick = () => foodPicker(defaultMeal());
  $('.user').onclick = () => {
    $('.menu').hidden = !$('.menu').hidden;
    $('.user').setAttribute('aria-expanded', String(!$('.menu').hidden));
  };
  automation.start();
  for(const [key,open] of Object.entries({devices:mobile.devices,reminders:automation.setup,offline:()=>location.assign('/offline.html'),import:automation.importer,...(admin?{recovery:automation.recovery}:{})})){
    $('#'+key).onclick=()=>{$('.user').click();open();};
  }
  if(admin) $('#family').onclick=family.manage;
  $('#security').onclick=()=>family.password(result=>{
    changes?.postMessage('change');
    identity={nonce:result.nonce,username,admin};
  });
  $('#logout').onclick = async () => {
    try { await api('logout', 'POST', {}); changes?.postMessage('change'); auth(false); location.reload(); }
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
  const endpoint = {diary:'diary?day=' + date, trends:reports.endpoint(date), targets:'history?day='+date}[page];
  try {
    const [data,settings]=await Promise.all([endpoint?api(endpoint):null,api('preferences')]);
    if (generation !== renderId) return;
    prefs=settings;
    ({diary:renderDiary, foods:renderFoods, trends:reports.show, targets:renderTargets})[page](main, data);
    void automation.update();
    if(page==='diary'&&key.startsWith('quick-')){
      window.history.replaceState(null,'','#diary');
      const action=key.slice(6);
      if(action==='food')foodPicker(defaultMeal());
      if(action==='barcode')scanForm(defaultMeal(),{q:'',filter:'all'});
      if(action==='water'||action==='weight')$('[data-track="'+action+'"]',main)?.click();
      if(action==='fast')$('[data-fasting]',main)?.click();
      if(action==='devices')mobile.devices();
      if(action==='reminders')automation.setup();
    }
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
function summary(data) {
  const {totals,targets,entries}=data;
  const partial=k=>totals.partial?.[k]||totals.reported[k]<entries.length?'*':'';
  const grams=k=>totals.micros[k]==null?'—':fmt(totals.micros[k],1)+' g'+partial(k);
  const coverage=Object.keys(totals.micros).some(k=>partial(k))?'· partial':'reported';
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
      <div class="fiber-row"><span>Fiber <b>${grams('fiber')}</b></span>
        <span>Net carbs <b>${grams('net')}</b></span></div>
      ${targets.exerciseCredit?`<small>Includes ${fmt(targets.exerciseCredit)} kcal exercise credit</small>`:''}
      ${targets.schedule?`<small>${esc(targets.schedule)} · scheduled target</small>`:''}
    </div></div>
    ${nutritionView.highlights(data)}
    <button class="open-micros" aria-label="Vitamins and minerals">${icon('levels',18)}
      All nutrients <span>${Object.keys(totals.micros).length} of ${microKeys.length} ${coverage}</span>${icon('chevron-right',17)}</button>
  </aside>`;
}
function portionText(entry) {
  const { food, unit, amount } = entry;
  const [name, weight] = food.units[unit];
  if(food.imported)return fmt(amount,3)+' × '+name+' · CSV';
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
    <div class="meals">${track.controls(data)}${energy.controls(data)}${plans.actions(false)}
    <div class="v-actions shortcuts"><button data-logs>Health log</button><button data-sources>Readings &amp; sources</button><button data-photos>Progress photos</button><button data-insights>Nutrition insights</button></div>
    <div class="n-bar">${nutritionView.tools()}${data.entries.length?'<button data-select-many>Select entries</button>':''}</div>
    ${prefs.groups.map(({id:name},i) => {
      const entries = data.entries.filter(e => e.meal === name);
      return `<section class="meal card">
        <div class="meal-header">
          <span class="tile ${name}">${icon(icons[meals.indexOf(name)]||"apple",24)}</span>
          <div><h2>${esc(mealName(name))}</h2><button class="meal-detail" data-breakdown="${name}" aria-label="Nutrition for ${esc(mealName(name))}">${display(sum(entries).kcal, 'kcal')}${icon('chevron-right',14)}</button></div>
          <button data-add="${name}" aria-label="Add food to ${esc(mealName(name))}" title="Add food to ${esc(mealName(name))}">${icon('plus',22)}</button>
        </div>
        ${plans.dueRows(data.due,name)}${plans.dueRows(data.planned,name,true)}
        ${entries.map(e => `<button class="entry" data-entry="${e.id}" aria-label="Edit ${esc(e.food.name)}">
          <span><b>${esc(e.food.name)}</b><small>${e.food.supplement?'Supplement · ':''}${e.time?esc(e.time)+' · ':''}<span>${esc(portionText(e))}</span></small></span>
          <span>${display(portion(e.food,e.amount,e.unit).kcal,'kcal')}</span>${icon('pencil',16)}</button>`).join('')}
        </section>`;
    }).join('')}</div>
    </div>`;
  $('#today').onclick = () => selectDate(today());
  $('[data-sources]',main).onclick=()=>mobile.sources(date,data.imperial);
  $('[data-logs]',main).onclick=()=>healthLog.open();
  $('[data-photos]',main).onclick=()=>healthLog.gallery();
  $('[data-insights]',main).onclick=()=>research.open(data);
  track.bind(main,data);
  energy.bind(main,data);
  plans.bind(main,data);
  $('#add').onclick = () => foodPicker(defaultMeal());
  $('.open-micros').onclick = () => nutritionView.show(data);
  nutritionView.bind(main,data);
  quick.bind(main,data);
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
    const filter=$('[data-field-filter]',details);
    if(filter) {
      filter.oninput=()=>{
        const q=filter.value.trim().toLowerCase();
        for(const set of details.querySelectorAll('fieldset')) {
          const group=$('legend',set).textContent.toLowerCase();
          for(const label of set.querySelectorAll('label')) {
            const key=$('input',label).name.split('-')[1];
            label.hidden=!(group+' '+labels[key]).toLowerCase().includes(q);
          }
          set.hidden=!$('label:not([hidden])',set);
        }
      };
      filter.onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
      details.addEventListener('invalid',()=>{filter.value='';filter.oninput();},true);
    }
    const count=$('summary small',details);
    const unit=count.textContent.split(' ').at(-1);
    details.addEventListener('input',()=>{
      const filled=Array.from(details.querySelectorAll('input[type=number]')).filter(input=>input.value!=='');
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
  <input type="search" aria-label="Search foods" placeholder="Search foods · 米饭, tofu…" maxlength="100"></div>
  <button class="scan-launch" aria-label="Scan barcode" title="Scan or enter a barcode">${icon('barcode',22)} Scan</button></div>
  <div class="tabs food-tabs">${[['all','All foods'],['favorites','Favorites'],['frequent','Frequent'],['recent','Recent'],['custom','My foods'],['recipes','Recipes'],['supplements','Supplements']].map(([key,label]) =>
    `<button data-filter="${key}">${label}</button>`).join('')}</div>
  <div class="cart n-actions"><button data-multi>Multi-add</button><button data-compare>Compare</button><button data-starters>家常菜</button><button data-review-cart hidden></button></div>
  <div class="results" aria-live="polite"></div>`;
let library = { q:'', filter:'all' };
function bindSearch(root, state, meal) {
  $('.scan-launch',root).onclick=()=>scanForm(meal,state);
  const input = $('input',root);
  input.value = state.q;
  const results = $('.results',root);
  const tabs = root.querySelectorAll('[data-filter]');
  const pick=quick.start(root,meal);
  const starters=$('[data-starters]',root);
  starters.hidden=!!meal;starters.onclick=plans.starters;
  let request = 0, timer;
  async function update() {
    const seq = ++request;
    if(!meal) $('#create').innerHTML=icon('plus')+(state.filter==='supplements'?' Supplement':' New food');
    if (meal) $('.new-food',root).innerHTML=icon('plus',18)+(state.filter==='recipes'?' New recipe':state.filter==='supplements'?' New supplement':' Create custom food');
    tabs.forEach(b => b.setAttribute('aria-pressed',String(b.dataset.filter === state.filter)));
    const params = new URLSearchParams({...state,remember:1});
    try {
      const list = await api('foods?' + params);
      if (seq !== request || !results.isConnected) return;
      const heading = state.q ? 'Search results' : { favorites:'Your favorites',frequent:'Most logged',recent:'Recently logged',custom:'Custom foods',recipes:'My recipes',supplements:'My supplements',all:'Suggested foods' }[state.filter];
      results.innerHTML = `<h3>${heading}</h3>` + (list.length ? list.map((food,i) =>
        `<div class="food-result"><button data-index="${i}">
          <span><b>${esc(food.name)}</b><small>${food.localName?esc(food.localName)+' · USDA · ':food.supplement?'Supplement · ':''}${food.imported?'CSV · exported portion':food.recipe ? plans.recipeLabel(food) :
            `${food.source ? 'Open Food Facts · ' : food.revision ? 'Custom · ' : ''}${fmt(food.kcal)} kcal per ${fmt(food.base,2)} ${food.measure || 'g'}`}</small></span>
          ${icon('chevron-right',18)}</button>
          <button data-fav="${i}" aria-label="Favorite ${esc(food.name)}" aria-pressed="${!!food.favorite}">${icon('star')}</button>
          ${!meal && food.revision ? `<button data-edit="${i}" aria-label="Edit ${esc(food.name)}">${icon('pencil',18)}</button>` : ''}</div>`).join('') :
        `<p>${state.q ? 'No matching foods. Try another name or create a custom food.' :
          state.filter==='favorites'?'Tap the star next to a food or recipe to keep it here.':state.filter==='frequent'?'Log a food to see your most used choices.':state.filter === 'recent' ? 'Recently logged foods will appear here.' : state.filter === 'recipes' ? 'Choose New recipe in Foods to save your first recipe.' : 'Create a custom food to save nutrition from a label.'}</p>`);
      results.querySelectorAll('[data-index]').forEach(b => pick(b,list[b.dataset.index],() => logForm(list[b.dataset.index], meal || defaultMeal(), null, meal ? () => foodPicker(meal,state) : null)));
      results.querySelectorAll('[data-fav]').forEach(b=>b.onclick=async()=>{
        const food=list[b.dataset.fav];
        b.disabled=true;
        try {
          await api('favorites','PUT',{id:food.id,favorite:!food.favorite});
          food.favorite=!food.favorite;
          b.setAttribute('aria-pressed',String(food.favorite));
          if(state.filter==='favorites') await update();
        } catch(error) { notify(error.message);await update(); }
        finally { b.disabled=false; }
      });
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
    ? plans.newRecipe(meal,()=>foodPicker(meal,state)) : customForm(null, meal, state,state.filter==='supplements'?{supplement:true}:null);
  bindSearch($('.picker',modal), state, meal);
}
function renderFoods(main) {
  main.innerHTML = `<div class="heading"><h1>Foods</h1><button class="primary" id="create">${icon('plus')} New food</button></div>
    ${plans.actions(true)}
    <div class="v-actions"><button data-rank>Rank foods</button><button data-import>Import CSV</button></div>
    <section class="card panel">${searchBox()}<p class="source">USDA FoodData Central, SR Legacy (2018). Packaged data from ${credit()}.</p></section>`;
  $('#create').onclick = () => customForm(null,null,null,library.filter==='supplements'?{supplement:true}:null);
  $('[data-rank]',main).onclick=()=>research.rank();
  $('[data-import]',main).onclick=automation.importer;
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
  const reported=Object.keys(data?.micros || {}).length+(goals?Object.keys(data?.maxima??{}).length:0);
  return `<details class="nutrient-fields"><summary>More nutrients <small>${reported} ${goals?'set':'reported'}</small></summary>
    <p>${goals?'Set optional minimums and upper limits. Leave a field blank to remove it. Both follow the selected starting date.':'Enter amounts per serving. Leave missing data blank. Use 0 only when the label reports zero.'}</p>
    <input type="search" data-field-filter aria-label="Find a nutrient field" placeholder="Find a nutrient or group">
    ${Object.entries(groups).map(([group,keys])=>`<fieldset><legend>${group}</legend><div class="fields">
      ${keys.filter(key=>goals||key!=='net').map(key=>`<label>${labels[key]} (${micro[key][1]})${goals?' · min':''}<input type="number" step="any" min="${goals?'0.000001':'0'}" max="100000000" inputmode="decimal" name="micro-${key}" placeholder="—" value="${data?.micros?.[key]??''}"></label>${goals?`<label>${labels[key]} · max (${micro[key][1]})<input type="number" step="any" min="0" max="100000000" inputmode="decimal" name="max-${key}" placeholder="—" value="${data?.maxima?.[key]??''}"></label>`:''}`).join('')}
    </div></fieldset>`).join('')}</details>`;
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
function customForm(food,meal,state,draft,previous,onSave) {
  const back=previous || (meal ? ()=>foodPicker(meal,state) : null);
  const item=food||draft;
  const dose=!!item?.supplement;
  openModal(dose?food?'Edit supplement':'New supplement':food?'Edit custom food':draft?.source?'Review product':'New custom food',
    `<form class="food-editor">
    ${item?.source?`<div class="label-note">${credit(item.source)}<p>Check the name, serving, units and amounts against your package before saving.</p></div>`:''}
    <label>Food name<input name="name" maxlength="100" required value="${esc(item?.name || (!draft && state?.q) || '')}"></label>
    <label>Barcode (optional)<input name="barcode" type="text" maxlength="32" inputmode="numeric" autocomplete="off" value="${esc(item?.barcode || '')}"></label>
    <div class="portion-fields"><label>Serving size<input type="number" name="base" value="${item?.base??(dose?1:100)}" step="any" inputmode="decimal" min="0.1" max="10000" required></label>
    <label>Unit<select name="measure" ${dose?'disabled':''}>${dose?'<option>Label dose</option>':''}<option value="g">Grams (g)</option><option value="ml" ${item?.measure==='ml'?'selected':''}>Milliliters (ml)</option></select></label></div>
    <p>Enter the amounts for one serving at this size. Fill any missing calories and macros from the label.</p>
    ${dose?'<small>Enter the number of doses per label serving. Use zero only where the label confirms zero. Track intake without dose advice.</small>':''}
    ${dose?'':`<div class="label-unit"><label>Label energy · 能量<select name="energyUnit"><option value="kcal">kcal · 千卡</option><option value="kj">kJ · 千焦</option></select></label>
      <small>For 每100克 or 每100毫升 set serving size to 100 g or ml. 蛋白质 protein · 碳水化合物 carbs · 脂肪 fat · 钠 sodium (mg).</small>
      <output class="conversion" aria-live="polite"></output></div>`}
    ${nutrientFields(item)}
    <label>Carbs on label<select name="basis">
      <option value="unknown">Unsure · leave net carbs blank</option>
      <option value="total" ${item?.basis==='total'?'selected':''}>Total · subtract reported fiber</option>
      <option value="available" ${item?.basis==='available'?'selected':''}>Available · already excludes fiber</option></select></label>
    ${microFields(item)}
    ${food ? '<p>Changes only apply to future entries.</p>' : ''}
    ${errorArea}<div class="actions">${food && !meal ? `<button type="button" class="remove">${icon('trash-2',17)} Delete</button>` : ''}
    <button class="primary">${meal ? 'Save & choose portion' : 'Save food'}</button></div></form>`, back);
  if(!dose) {
    const unit=$('[name=energyUnit]',modal),energy=$('[name=kcal]',modal);
    const refresh=()=>{
      const kj=unit.value==='kj';
      energy.parentNode.firstChild.textContent=kj?'Energy (kJ)':'Calories (kcal)';
      energy.max=kj?418400:100000;
      $('.conversion',modal).textContent=energy.value===''?'':' ≈ '+fmt(Number(energy.value)*(kj?1/4.184:4.184),2)+(kj?' kcal':' kJ');
    };
    unit.onchange=()=>{
      if(energy.value!=='') energy.value=Number((Number(energy.value)*(unit.value==='kj'?4.184:1/4.184)).toPrecision(12));
      refresh();
    };
    energy.oninput=refresh;refresh();
  }
  const path = food ? 'foods/' + food.id.slice(1) : 'foods';
  if (food && !meal) $('.remove',modal).onclick = () => confirmDelete('food', 'Remove ' + food.name + ' from My foods? Existing entries will stay in your diary.', path, food.revision, () => customForm(food));
  submitForm($('form',modal), async fields => {
    if(fields.get('energyUnit')==='kj') fields.set('kcal',String(Number((Number(fields.get('kcal'))/4.184).toPrecision(12))));
    const saved = await api(path, food ? 'PUT' : 'POST', {
      name:fields.get('name'), base:Number(fields.get('base')), ...valuesFrom(fields), revision:food?.revision,
      supplement:dose,basis:fields.get('basis'),barcode:fields.get('barcode').trim(),measure:dose?'g':fields.get('measure'),source:item?.source
    });
    if(onSave) return onSave(saved);
    if (meal) {
      if(page==='foods') render();
      return logForm(saved, meal, null, state ? ()=>foodPicker(meal,state) : null);
    }
    modal.close();
    library = { q:'',filter:dose?'supplements':'custom' };
    await render();
    notify('Food saved');
  });
}
function logForm(food, meal, entry, back, suggested) {
  const measure=food.measure||'g';
  const {unit,amount}=entry??suggested??defaultPortion(food);
  openModal(entry ? 'Edit entry' : 'Log food', `<form>
    <div class="food-title"><h3>${esc(food.name)}</h3>
    <small>${food.supplement?'Supplement · ':food.localName?esc(food.localName)+' · ':''}${food.recipe ? plans.recipeLabel(food) : food.source ? credit(food.source) : food.revision ? 'Custom food' : 'USDA · ' + esc(food.description)}${food.barcode?' · '+esc(food.barcode):''}</small>
    ${!entry && food.revision?`<button type="button" class="edit-label">Edit ${food.recipe?'recipe':'label'}</button>`:''}</div>
    ${!entry&&!suggested&&food.last?'<small>Starting with the last logged portion</small>':''}
    ${entry&&food.recipe?food.ingredients?'<button type="button" class="outline" data-expand>Expand to ingredients</button>':'<small>This older entry has no ingredient snapshot. Its original totals are preserved.</small>':''}
    <div class="portion-fields"><label>Amount<input name="amount" type="number" step="any" inputmode="decimal" min="0.001" max="100000" value="${amount}" required></label>
    <label>Unit<select name="unit">${food.units.map(([label, grams],i) =>
      `<option value="${i}" ${i===unit ? 'selected' : ''}>${i === 0 ? (food.imported?esc(label)+' (portion)':measure==='dose'?'Dose':measure==='serving'?'Serving':measure==='ml'?'Milliliters (ml)':'Grams (g)') : esc(label) + ' (' + fmt(grams, 3) + ' '+measure+')'}</option>`).join('')}</select></label></div>
    <div><div class="nutrition" aria-live="polite"></div><small class="portion-weight"></small></div>
    <details class="portion-micro"><summary>All nutrients <small>${Object.keys(food.micros||{}).length} reported</small></summary>
    <p>${food.recipe?'Partial totals include only ingredients with data. A dash means no data.':food.micros?'A dash means the value was not reported.':'This earlier entry was saved before micronutrient tracking.'}</p><div class="portion-list"></div></details>
    <div class="fields"><label>Meal<select name="meal">${mealOptions(meal)}</select></label>
    <label>Date<input type="date" name="day" min="1900-01-01" max="2199-12-31" value="${entry?.day || date}" required></label></div>
    <label>Meal time <small>Optional · local time</small><input type="time" name="time" value="${entry?entry.time??'':date===today()?new Date().toTimeString().slice(0,5):''}"></label>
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
    } else if (!amountEdited) inputs.amount.value = inputs.unit.value === '0' && !food.supplement ? '100' : '1';
    update();
  };
  update();
  const path = entry ? 'entries/' + entry.id : 'entries';
  if (entry) $('.remove',modal).onclick=()=>quick.remove([entry],()=>logForm(food,meal,entry));
  if ($('[data-expand]',form)) $('[data-expand]',form).onclick=()=>quick.expand(entry);
  submitForm(form, async fields => {
    const day = fields.get('day');
    await api(path, entry ? 'PUT' : 'POST', {
      day, time:fields.get('time')||null, meal: fields.get('meal'), amount: Number(fields.get('amount')), unit: Number(fields.get('unit')),
      foodId: food.id, foodRevision: food.revision, revision: entry?.revision
    });
    date = day;
    modal.close();
    if (page === 'diary') await render();
    else location.hash = 'diary';
    notify(entry ? 'Entry updated' : 'Added to ' + mealName(fields.get('meal')).toLowerCase());
  });
}
function renderTargets(main, history) {
  const {targets,revision,latest,dates,effective:active}=history;
  const effective=date;
  const until=dates.filter(d=>d.day>date).at(-1);
  const source=dates.find(d=>d.day<=date);
  main.innerHTML = `<div class="heading"><h1>Daily targets</h1>${datePicker(date,'From '+dateText(date,{dateStyle:'medium'}))}</div>
    <section class="card panel"><form><h2>Calories & macronutrients</h2>
      <p>Saving sets goals from <b>${dateText(date,{dateStyle:'medium'})}</b>${until?' through '+dateText(shift(until.day,-1),{dateStyle:'medium'}):' onward'}. Earlier days keep their targets.</p>
      <details class="target-history"><summary>Target history · ${source?'Using '+source.day:'Original targets'}</summary>
      <small>Choose a date above to set a new starting point. Each change lasts until the next one. Initial values are examples.</small>
      ${dates.map(d=>`<button type="button" data-effective="${d.day}">${dateText(d.day,{dateStyle:'medium'})} · ${fmt(d.kcal)} kcal</button>`).join('')}</details>
      ${targets.adaptive?`<div class="energy-preview">Adaptive maintenance · exercise credit paused
        <label class="active-check"><input type="checkbox" name="clearPlan">Return to manual targets</label></div>`:''}
      ${targets.plan?`<div class="energy-preview">Goal Rate · ${fmt(targets.plan.baseline)} ${targets.plan.adjustment<0?'−':'+'} ${fmt(Math.abs(targets.plan.adjustment))} = <b>${fmt(targets.kcal)} kcal/day</b>
        <label class="active-check"><input type="checkbox" name="clearPlan">End plan and keep these calories</label></div>`:''}
      <button type="button" class="cycle-open" data-cycle>${icon('calendar-days',18)}
        <span>Target schedule<small>${dateText(date)} · ${esc(active.schedule||'Base')} · ${fmt(active.kcal)} kcal</small></span>${icon('chevron-right',18)}</button>
      ${active.exerciseCredit?`<small>The displayed total includes ${fmt(active.exerciseCredit)} kcal of activity. This form edits the base target.</small>`:''}
      ${active.schedule?'<small>The form below edits Base. Your schedule takes priority on this date.</small>':''}
      ${profile.actions()}<button type="button" class="outline" data-adaptive>${icon('scale',17)} Adaptive maintenance</button>${nutrientFields(targets,true)}<button type="button" class="outline" data-ref>Reference targets</button>${microFields(targets,true)}${errorArea}
      <div class="actions"><a href="#diary" class="outline">Back to diary</a><button class="primary">Save targets</button></div>
    </form></section>`;
  $('[data-ref]',main).onclick=()=>research.references($('form',main));
  $('[data-adaptive]',main).onclick=()=>energy.open(date,'adaptive');
  $('[data-cycle]',main).onclick=()=>goalUI.edit(history);
  const currentSplit=profile.bind($('form',main),targets.ratios,latest);
  main.querySelectorAll('[data-effective]').forEach(b=>b.onclick=()=>selectDate(b.dataset.effective));
  if(expandGoals) {
    expandGoals=false;
    const group=$('.nutrient-fields',main);
    group.open=true;
    group.scrollIntoView();
  }
  submitForm($('form', main), async fields => {
    const maxima=Object.fromEntries(microKeys.filter(k=>fields.get('max-'+k)!=='').map(k=>[k,Number(fields.get('max-'+k))]));
    await api('targets','PUT',{...valuesFrom(fields),maxima,...currentSplit(),day:effective,revision,previous:targets});
    notify('Daily targets saved');
    location.hash = 'diary';
  });
}

async function start() {
  try {
    const session = await api('session');
    if (session.signedIn) enter(session);
    else auth(session.setup);
  } catch {
    app.innerHTML = '<main class="login"><section class="card retry"><p>Can’t reach your diary.</p><button class="primary">Try again</button></section></main>';
    $('button',app).onclick = start;
  }
}
start();
