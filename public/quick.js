import {sum,portion,labels,shift} from './shared.js';
import {value,keys,defaultPortion,scaledIngredients} from './nutrition.js';

export function quickTools(ui,plans) {
  const {api,$,modal,esc,icon,fmt,display,openModal,submitForm,errorArea,render,notify,defaultMeal,portionText,mealOptions,mealName}=ui;
  const ref=e=>({id:e.id,revision:e.revision});
  const row=(food)=>({food,...defaultPortion(food)});
  const item=({food,amount,unit,index})=>({foodId:food.id,foodRevision:food.revision,amount,unit,index});
  function controls({food,amount,unit},i) {
    return `<div class="fields"><label>Amount<input aria-label="Amount · ${esc(food.name)}" type="number" min="0.001" step="any" max="100000" required inputmode="decimal" value="${amount}" data-qty="${i}"></label>
      <label>Unit<select data-unit="${i}" aria-label="Unit · ${esc(food.name)}">${food.units.map(([name,n],j)=>`<option value="${j}" ${unit===j?'selected':''}>${esc(name)}${j?' · '+fmt(n,3)+' '+(food.measure||'g'):''}</option>`).join('')}</select></label></div>`;
  }
  function bindAmounts(root,list,refresh) {
    root.querySelectorAll('[data-qty]').forEach(b=>b.oninput=()=>{list[b.dataset.qty].amount=Number(b.value);refresh();});
    root.querySelectorAll('[data-unit]').forEach(b=>b.onchange=()=>{list[b.dataset.unit].unit=Number(b.value);refresh();});
  }
  function picker(title,choose,back,ingredients=false) {
    openModal(title,`<div class="n-view"><input type="search" placeholder="Search foods${ingredients?'':' or recipes'}" aria-label="Find food">
      <div class="choices" aria-live="polite"></div></div>`,back);
    const input=$('input',modal),out=$('.choices',modal);
    let seq=0,timer;
    async function search() {
      const request=++seq;
      try {
        const list=await api('foods?remember=1&ingredients='+Number(ingredients)+'&q='+encodeURIComponent(input.value.trim()));
        if(seq!==request) return;
        out.innerHTML=list.map((f,i)=>`<button class="n-row" data-pick="${i}"><span><b>${esc(f.name)}</b>
          <small>${esc(f.localName||'')} ${f.recipe?'Recipe':f.supplement?'Supplement':f.revision?'My food':'USDA'} · ${fmt(f.kcal)} kcal / ${fmt(f.base,2)} ${f.measure||'g'}</small></span>${icon('plus',17)}</button>`).join('')||'<p>No matches. Try another name.</p>';
        out.querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>choose(row(list[b.dataset.pick])));
      } catch(e) {out.textContent=e.message;}
    }
    input.oninput=()=>{seq++;clearTimeout(timer);timer=setTimeout(search,150);};
    search();input.focus();
  }
  function compare(list=[]) {
    openModal('Compare portions',`<div class="n-view">
      <p>Set the actual portion on each side. A dash means unreported. * indicates a partial amount.</p>
      <div class="compare-pick">${[0,1].map(i=>`<div><button data-side="${i}">${icon('pencil',15)} ${esc(list[i]?.food.name||'Choose '+(i?'B':'A'))}</button>
        ${list[i]?controls(list[i],i):''}</div>`).join('')}</div>
      <div class="compare-data"></div></div>`);
    modal.querySelectorAll('[data-side]').forEach(b=>b.onclick=()=>picker('Choose food or recipe',chosen=>{
      list[b.dataset.side]=chosen;compare(list);
    },()=>compare(list)));
    function redraw() {
      if(!list[0]||!list[1]) return;
      const parts=list.map(r=>portion(r.food,r.amount,r.unit));
      $('.compare-data',modal).innerHTML=`<div class="compare-head"><b>Nutrient</b><b>A</b><b>B</b></div>`+
        keys.filter(k=>parts.some(p=>value(p,k)!=null)).map(k=>`<div><span>${labels[k]}</span>${parts.map((part,i)=>`<b>${esc(display(value(part,k),k))}${list[i].food.partial?.includes(k)?'*':''}</b>`).join('')}</div>`).join('');
    }
    bindAmounts(modal,list,redraw);redraw();
  }
  function start(root,meal) {
    let multi=false;
    const cart=new Map(),bar=$('.cart',root),toggle=$('[data-multi]',root),review=$('[data-review-cart]',root);
    const sync=()=>{
      toggle.setAttribute('aria-pressed',String(multi));
      toggle.textContent=multi?'Cancel multi-add':'Multi-add';
      review.hidden=!multi;review.disabled=!cart.size;
      review.textContent='Review ('+cart.size+')';
      bar.classList.toggle('collecting',multi);
      root.querySelectorAll('[data-index]').forEach(b=>{
        if(!multi) b.removeAttribute('aria-pressed');
        else b.setAttribute('aria-pressed',String(cart.has(b.dataset.id)));
      });
    };
    toggle.onclick=()=>{multi=!multi;cart.clear();sync();};
    $('[data-compare]',root).onclick=()=>compare();
    review.onclick=()=>editor('add',[...cart.values()],meal||defaultMeal());
    sync();
    return (btn,food,single)=>{
      btn.dataset.id=food.id;
      if(multi) btn.setAttribute('aria-pressed',String(cart.has(food.id)));
      btn.onclick=()=>{
        if(!multi) return single();
        if(cart.has(food.id)) cart.delete(food.id);
        else if(cart.size<100) cart.set(food.id,row(food));
        else return notify('Review up to 100 items at once');
        sync();
      };
    };
  }
  function undo(result,message) {
    notify(message);
    const button=document.createElement('button');
    button.textContent='Undo';$('#toast').append(button);
    button.onclick=async()=>{
      button.disabled=true;
      try {
        await api('batch','POST',{action:'undo',token:result.token});
        await render();notify('Restored');
      } catch(e){notify(e.message);}
    };
    ui.holdToast();
  }
  function remove(list,back) {
    const single=list.length===1;
    openModal(single?'Delete entry?':'Delete entries?',`<p>${single?'Remove '+esc(list[0].food.name)+' from '+esc(mealName(list[0].meal))+'?':'Remove '+list.length+' selected entries?'}</p>
      <form>${errorArea}<div class="actions"><button type="button" class="outline">Cancel</button><button class="primary danger">Delete ${single?'entry':'entries'}</button></div></form>`);
    $('.outline',modal).onclick=back||(()=>modal.close());
    submitForm($('form',modal),async()=>{
      const result=await api('batch','POST',{action:'delete',items:list.map(ref)});
      modal.close();await render();undo(result,'Deleted');
    });
  }
  function editor(action,list,meal,source,settings={}) {
    const expand=action==='expand',add=action==='add',copy=action==='copy',edit=action==='update';
    const title=expand?'Edit recipe ingredients':add?'Review foods':copy?'Copy entries':'Edit entries';
    const day=settings.day??(copy?shift(ui.day(),1):ui.day());
    const selected=settings.meal??meal;
    openModal(title,`<form class="batch">
      ${expand?`<p>Replace ${esc(source.food.name)} with its individual ingredients in this meal only. The saved recipe stays unchanged.</p>`:
        `<div class="fields"><label>Date<input name="day" value="${day}" type="date" required min="1900-01-01" max="2199-12-31"></label>
        <label>Meal<select name="meal">${add?'':'<option value="">Keep groups</option>'}${mealOptions(selected)}</select></label></div>
        <label>Time · ${add?'optional':'blank keeps times'}<input type="time" name="time" value="${settings.time??''}"></label>`}
      <div class="batch-total"></div><div class="batch-items"></div>
      ${add||expand?'<button type="button" class="outline" data-extra>+ Add '+(expand?'ingredient':'food')+'</button>':''}
      ${errorArea}<button class="primary">${expand?'Replace entry':add?'Add to diary':copy?'Copy entries':'Save changes'}</button></form>`);
    const form=$('.batch',modal),out=$('.batch-items',form);
    function refresh() {
      const n=sum(list);
      $('.batch-total',form).textContent=list.length+' items · '+fmt(n.kcal)+' kcal · '+fmt(n.protein,1)+' g protein';
    }
    const resume=()=>editor(action,list,meal,source,Object.fromEntries(new FormData(form)));
    function draw() {
      out.innerHTML=list.map((r,i)=>`<div class="batch-one"><div class="row"><b>${esc(r.food.name)}</b>
        ${expand?`<button type="button" data-swap="${i}">Swap</button>`:''}
        <button type="button" data-drop="${i}" aria-label="Remove from selection">${icon('x',17)}</button></div>
        ${r.meal?`<small>${esc(mealName(r.meal))}</small>`:r.food.last?'<small>Last logged portion</small>':''}
        ${controls(r,i)}</div>`).join('');
      bindAmounts(out,list,refresh);refresh();
      out.querySelectorAll('[data-drop]').forEach(b=>b.onclick=()=>{list.splice(Number(b.dataset.drop),1);draw();});
      out.querySelectorAll('[data-swap]').forEach(b=>b.onclick=()=>picker('Swap ingredient',r=>{list[b.dataset.swap]=r;resume();},resume,true));
    }
    draw();
    if(add||expand) $('[data-extra]',form).onclick=()=>picker(expand?'Add ingredient':'Add another food',r=>{list.push(r);resume();},resume,expand);
    submitForm(form,async fields=>{
      if(!list.length) throw new Error('Choose at least one item.');
      const day=fields.get('day')||source?.day;
      const result=await api('batch','POST',{action,day,meal:fields.get('meal')||undefined,time:fields.get('time')||undefined,
        source:source?ref(source):undefined,items:list.map(r=>edit||copy?{...ref(r),amount:r.amount,unit:r.unit}:item(r))});
      modal.close();
      await ui.diary(day);
      if(expand) undo(result,'Ingredients logged');
      else notify(copy?'Entries copied':edit?'Entries updated':'Added to diary');
    });
  }
  function select(data,initial) {
    const list=data.entries;
    openModal('Select entries',`<div class="n-view"><label class="active-check"><input type="checkbox" data-every> Whole day</label>
      <div>${list.map((e,i)=>`<label class="n-row"><span><b>${esc(e.food.name)}</b>
        <small>${esc(mealName(e.meal))} · ${esc(portionText(e))}</small></span>
        <input type="checkbox" data-select="${i}" ${e===initial?'checked':''}></label>`).join('')}</div>
      <small>Copy to another day or meal. For a new recipe, select individual foods only.</small>
      <div class="error" role="alert"></div><div class="n-actions">
        <button data-do="update">Edit</button><button data-do="copy">Copy</button>
        <button data-do="recipe">Recipe</button><button data-do="delete">Delete</button>
      </div></div>`);
    const boxes=[...modal.querySelectorAll('[data-select]')],all=$('[data-every]',modal);
    all.onchange=()=>boxes.forEach(b=>b.checked=all.checked);
    boxes.forEach(b=>b.onchange=()=>all.checked=boxes.every(x=>x.checked));
    modal.querySelectorAll('[data-do]').forEach(b=>b.onclick=()=>{
      const chosen=boxes.filter(x=>x.checked).map(x=>list[x.dataset.select]),action=b.dataset.do;
      const err=$('.error',modal);
      if(!chosen.length || chosen.length>100) {err.textContent='Choose 1–100 entries.';return;}
      if(action==='delete') return remove(chosen,()=>select(data));
      if(action==='recipe') {
        if(chosen.some(e=>e.food.recipe || e.food.supplement)) {err.textContent='Choose individual foods only.';return;}
        return plans.fromEntries(chosen);
      }
      editor(action,structuredClone(chosen));
    });
  }
  function bind(main,data) {
    const button=$('[data-select-many]',main);
    if(button) button.onclick=()=>select(data);
    main.querySelectorAll('[data-entry]').forEach(b=>{
      let start;
      b.onpointerdown=e=>{if(e.isPrimary && e.pointerType==='touch') start=[e.clientX,e.clientY];};
      b.onpointercancel=()=>start=null;
      b.onpointerup=e=>{
        if(!start) return;
        const dx=e.clientX-start[0],dy=e.clientY-start[1];start=null;
        if(Math.abs(dx)<72||Math.abs(dy)>36) return;
        // A synthetic click may follow touch release on Android.
        const skip=event=>{event.preventDefault();event.stopImmediatePropagation();};
        b.addEventListener('click',skip,{once:true,capture:true});
        setTimeout(()=>b.removeEventListener('click',skip,true),400);
        const entry=data.entries.find(r=>r.id===Number(b.dataset.entry));
        if(dx>0) select(data,entry);
        else remove([entry]);
      };
    });
  }
  const expand=entry=>editor('expand',scaledIngredients(entry),entry.meal,entry);
  return {start,bind,expand,remove,compare};
}
