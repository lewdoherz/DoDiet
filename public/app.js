import { meals, labels, nutrients, shift, monday, validDay, portion, sum } from './shared.js';

const $ = (selector, root = document) => root.querySelector(selector);
const app = $('#app');
const modal = $('#modal');
const esc = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]));
const icon = (name, size = 20) => `<svg class="icon" width="${size}" height="${size}" aria-hidden="true"><use href="/icons.svg#${name}"></use></svg>`;
const logo = '<span class="brand"><img src="/mark.svg" width="36" height="36" alt="">DoDiet</span>';
const fmt = (n, decimals = 0) => n.toLocaleString('en-US', { maximumFractionDigits: decimals });
const display = (n, key) => fmt(n, key === 'kcal' ? 0 : 1) + (key === 'kcal' ? ' kcal' : ' g');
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
  </aside>`;
}
function portionText(entry) {
  const { food, unit, amount } = entry;
  const [name, weight] = food.units[unit];
  return unit === 0 ? fmt(amount, 3) + ' g' : `${fmt(amount,3)} ${name} · ${fmt(weight * amount, 2)} g`;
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
    <div class="meals">${meals.map((name,i) => {
      const entries = data.entries.filter(e => e.meal === name);
      return `<section class="meal card">
        <div class="meal-header">
          <span class="tile ${name}">${icon(icons[i],24)}</span>
          <div><h2>${name}</h2><span class="muted">${display(sum(entries).kcal, 'kcal')}</span></div>
          <button data-add="${name}" aria-label="Add food to ${name}" title="Add food to ${name}">${icon('plus',22)}</button>
        </div>
        ${entries.map(e => `<button class="entry" data-entry="${e.id}" aria-label="Edit ${esc(e.food.name)}">
          <span><b>${esc(e.food.name)}</b><small>${esc(portionText(e))}</small></span>
          <span>${display(portion(e.food,e.amount,e.unit).kcal,'kcal')}</span>${icon('pencil',16)}</button>`).join('')}
        </section>`;
    }).join('')}</div>
    </div>`;
  $('#today').onclick = () => selectDate(today());
  $('#add').onclick = () => foodPicker(defaultMeal());
  main.querySelectorAll('[data-day]').forEach(b => b.onclick = () => selectDate(b.dataset.day));
  main.querySelectorAll('[data-add]').forEach(b => b.onclick = () => foodPicker(b.dataset.add));
  main.querySelectorAll('[data-entry]').forEach(b => b.onclick = () => {
    const entry = data.entries.find(e => e.id === Number(b.dataset.entry));
    logForm(entry.food, entry.meal, entry);
  });
}
function openModal(title, content, back) {
  modal.innerHTML = `<div class="modal-heading">${back ? `<button aria-label="Back">${icon('arrow-left')}</button>` : ''}
    <h2 id="modal-title">${title}</h2><button aria-label="Close">${icon('x')}</button></div>
    <div class="modal-body">${content}</div>`;
  if (back) $('[aria-label="Back"]', modal).onclick = back;
  $('[aria-label="Close"]', modal).onclick = () => modal.close();
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function submitForm(form, save) {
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

const searchBox = () => `<div class="search-field">${icon('search',20)}
  <input type="search" aria-label="Search foods" placeholder="Search foods…" maxlength="100"></div>
  <div class="tabs">${[['all','All foods'],['recent','Recent'],['custom','My foods']].map(([key,label]) =>
    `<button data-filter="${key}">${label}</button>`).join('')}</div>
  <div class="results" aria-live="polite"></div>`;
let library = { q:'', filter:'all' };
function bindSearch(root, state, meal) {
  const input = $('input',root);
  input.value = state.q;
  const results = $('.results',root);
  const tabs = root.querySelectorAll('[data-filter]');
  let request = 0, timer;
  async function update() {
    const seq = ++request;
    tabs.forEach(b => b.setAttribute('aria-pressed',String(b.dataset.filter === state.filter)));
    const params = new URLSearchParams(state);
    try {
      const list = await api('foods?' + params);
      if (seq !== request || !results.isConnected) return;
      const heading = state.q ? 'Search results' : { recent:'Recently logged',custom:'Custom foods',all:'Suggested foods' }[state.filter];
      results.innerHTML = `<h3>${heading}</h3>` + (list.length ? list.map((food,i) =>
        `<div class="food-result"><button data-index="${i}">
          <span><b>${esc(food.name)}</b><small>${food.revision ? 'Custom · ' : ''}${fmt(food.kcal)} kcal per ${fmt(food.base,2)} g</small></span>
          ${icon('chevron-right',18)}</button>
          ${!meal && food.revision ? `<button data-edit="${i}" aria-label="Edit ${esc(food.name)}">${icon('pencil',18)}</button>` : ''}</div>`).join('') :
        `<p>${state.q ? 'No matching foods. Try another name or create a custom food.' :
          state.filter === 'recent' ? 'Recently logged foods will appear here.' : 'Create a custom food to save nutrition from a label.'}</p>`);
      results.querySelectorAll('[data-index]').forEach(b => b.onclick = () => logForm(list[b.dataset.index], meal || defaultMeal(), null, meal ? () => foodPicker(meal,state) : null));
      results.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => customForm(list[b.dataset.edit]));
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
    <button class="new-food">${icon('plus',18)} Create custom food</button>${searchBox()}</div>`);
  $('.new-food',modal).onclick = () => customForm(null, meal, state);
  bindSearch($('.picker',modal), state, meal);
}
function renderFoods(main) {
  main.innerHTML = `<div class="heading"><h1>Foods</h1><button class="primary" id="create">${icon('plus')} New food</button></div>
    <section class="card panel">${searchBox()}<p class="source">Food data from USDA FoodData Central, SR Legacy (2018). Select a food to log a portion.</p></section>`;
  $('#create').onclick = () => customForm();
  bindSearch($('.panel'), library);
}
function nutrientFields(data, targets = false) {
  return `<div class="fields">${nutrients.map(k =>
    `<label>${labels[k]} (${k === 'kcal' ? 'kcal' : 'g'})<input name="${k}" type="number" step="any" min="${targets ? 1 : 0}" max="${targets ? (k === 'kcal' ? 50000 : 5000) : 100000}" inputmode="decimal" value="${data?.[k] ?? ''}" required></label>`).join('')}</div>`;
}
const valuesFrom = fields => Object.fromEntries(nutrients.map(k => [k,Number(fields.get(k))]));
function customForm(food, meal, state) {
  const back = meal ? () => foodPicker(meal, state) : null;
  openModal(food ? 'Edit custom food' : 'New custom food',
    `<form><label>Food name<input name="name" maxlength="100" required value="${esc(food?.name || state?.q || '')}"></label>
    <label>Serving weight (g)<input type="number" name="base" value="${food?.base ?? 100}" step="any" inputmode="decimal" min="0.1" max="10000" required></label>
    <p>Enter nutrition for one serving at this weight.</p>${nutrientFields(food)}
    ${food ? '<p>Changes only apply to future entries.</p>' : ''}
    ${errorArea}<div class="actions">${food ? `<button type="button" class="remove">${icon('trash-2',17)} Delete</button>` : ''}
    <button class="primary">${meal ? 'Save & choose portion' : 'Save food'}</button></div></form>`, back);
  const path = food ? 'foods/' + food.id.slice(1) : 'foods';
  if (food) $('.remove',modal).onclick = () => confirmDelete('food', 'Remove ' + food.name + ' from My foods? Existing entries will stay in your diary.', path, food.revision, () => customForm(food));
  submitForm($('form',modal), async fields => {
    const saved = await api(path, food ? 'PUT' : 'POST', {
      name:fields.get('name'), base:Number(fields.get('base')), ...valuesFrom(fields), revision:food?.revision
    });
    if (meal) return logForm(saved, meal, null, back);
    modal.close();
    library = { q:'',filter:'custom' };
    await render();
    notify('Food saved');
  });
}
function logForm(food, meal, entry, back) {
  const defaultUnit = food.revision ? 1 : 0;
  const unit = entry?.unit ?? defaultUnit;
  const amount = entry?.amount ?? (unit ? 1 : 100);
  openModal(entry ? 'Edit entry' : 'Log food', `<form>
    <div class="food-title"><h3>${esc(food.name)}</h3>
    <small>${food.revision ? 'Custom food' : 'USDA · ' + esc(food.description)}</small></div>
    <div class="portion-fields"><label>Amount<input name="amount" type="number" step="any" inputmode="decimal" min="0.001" max="100000" value="${amount}" required></label>
    <label>Unit<select name="unit">${food.units.map(([label, grams],i) =>
      `<option value="${i}" ${i===unit ? 'selected' : ''}>${i === 0 ? 'Grams (g)' : esc(label) + ' (' + fmt(grams, 3) + ' g)'}</option>`).join('')}</select></label></div>
    <div><div class="nutrition" aria-live="polite"></div><small class="portion-weight"></small></div>
    <div class="fields"><label>Meal<select name="meal">${meals.map(m => `<option ${m===meal?'selected':''}>${m}</option>`).join('')}</select></label>
    <label>Date<input type="date" name="day" min="1900-01-01" max="2199-12-31" value="${entry?.day || date}" required></label></div>
    ${errorArea}<div class="actions">${entry ? `<button type="button" class="remove">${icon('trash-2',17)} Delete</button>` : ''}
    <button class="primary">${entry ? 'Save changes' : 'Add to diary'}</button></div></form>`, back);
  const form = $('form',modal);
  const inputs = form.elements;
  function update() {
    const n = portion(food, Number(inputs.amount.value), Number(inputs.unit.value));
    $('.portion-weight',form).textContent = inputs.unit.value === '0' ? '' : 'Portion weight · ' + fmt(n.grams,3) + ' g';
    $('.nutrition',form).innerHTML = nutrients.map(k =>
      `<div><small>${labels[k]}</small><b>${display(n[k],k)}</b></div>`).join('');
  }
  let amountEdited = false;
  inputs.amount.oninput = () => { amountEdited = true; update(); };
  inputs.unit.onchange = () => {
    if (!amountEdited) inputs.amount.value = inputs.unit.value === '0' ? '100' : '1';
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
      ${nutrientFields(targets,true)}${errorArea}
      <div class="actions"><a href="#diary" class="outline">Back to diary</a><button class="primary">Save targets</button></div>
    </form></section>`;
  submitForm($('form', main), async fields => {
    await api('targets','PUT',valuesFrom(fields));
    notify('Daily targets saved');
    location.hash = 'diary';
  });
}

function renderTrends(main, { days, targets }) {
  const logged = days.filter(d => d.count);
  const average = logged.reduce((s,d) => s + d[metric],0) / logged.length;
  const max = Math.max(targets[metric], ...days.map(d => d[metric])) * 1.12;
  const col = 100 / days.length;
  const target = 100 - targets[metric] / max * 100;
  main.innerHTML = `<div class="heading"><h1>Trends</h1>
    ${datePicker(date,'Ending ' + dateText(date,{month:'short',day:'numeric',year:'numeric'}))}</div>
    <section class="card panel trends">
      <div class="row"><div class="tabs">${[7,30].map(n => `<button aria-pressed="${n===trendDays}" data-count="${n}">${n} days</button>`).join('')}</div>
      <select aria-label="Metric">${nutrients.map(k=>`<option value="${k}" ${metric===k?'selected':''}>${labels[k]}</option>`).join('')}</select></div>
      <div class="row chart-heading"><div><small>Average per logged day</small>
        <h2>${logged.length ? display(average,metric) : 'No entries yet'}</h2></div>
        <div class="legend">Target ${display(targets[metric],metric)}</div></div>
      <svg class="chart ${metric}" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Daily ${labels[metric]}">
        ${days.map((d,i) => `<rect x="${col*(i+0.2)}" y="${100-d[metric]/max*100}" height="${d[metric]/max*100}" width="${col*0.6}"><title>${dateText(d.day)} · ${d.count ? display(d[metric],metric) : 'No entries'}</title></rect>`).join('')}
        <line x1="0" x2="100" y1="${target}" y2="${target}" vector-effect="non-scaling-stroke" />
      </svg>
      <div class="row axis">${(trendDays===7 ? days : [days[0],days[9],days[19],days[29]]).map(d => `<span>${dateText(d.day,trendDays===7?{weekday:'short'}:undefined)}</span>`).join('')}</div>
      <p>${logged.length} of ${days.length} days logged. Days without entries are excluded from the average.</p>
      <h3>Daily totals</h3>
      ${days.reverse().map(d => `<button class="row trend-day" data-jump="${d.day}">${dateText(d.day,{weekday:'short',month:'short',day:'numeric'})}
        <span>${d.count ? display(d[metric],metric) : '—'} ${icon('chevron-right',16)}</span></button>`).join('')}
    </section>`;
  $('select',main).onchange = e => { metric = e.target.value; render(); };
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
