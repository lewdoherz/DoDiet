const units=[
  [/^(?:市斤|斤|jin\b)/i,'g',500],[/^(?:市两|两|liang\b)/i,'g',50],
  [/^(?:kg\b|kilograms?\b|公斤|千克)/i,'g',1000],
  [/^(?:g\b|grams?\b|克)/i,'g',1],
  [/^(?:oz\b|ounces?\b)/i,'g',28.349523125],
  [/^(?:lb[s]?\b|pounds?\b)/i,'g',453.59237],
  [/^(?:l\b|lit(?:er|re)s?\b|升)/i,'ml',1000],
  [/^(?:ml\b|millilit(?:er|re)s?\b|毫升)/i,'ml',1],
  [/^(?:cups?\b|杯)/i,'cup',1],[/^(?:tbsp\b|tablespoons?\b|汤匙)/i,'tbsp',1],
  [/^(?:tsp\b|teaspoons?\b|茶匙)/i,'tsp',1],[/^servings?\b/i,'serving',1]
];
export function parseLine(line) {
  let text=line.trim().replace(/^[*•-]\s*/,'').replace(/[½¼¾⅓⅔]/g,c=>' '+({'½':'1/2','¼':'1/4','¾':'3/4','⅓':'1/3','⅔':'2/3'})[c]).trim();
  // Accept common Chinese ingredient-first lines as well as quantity first.
  text=text.normalize('NFKC').replace(/半(?=市?[斤两])/g,'0.5').replace(/[一二两三四五六七八九十](?=市?[斤两])/g,c=>c==='两'?'2':String('〇一二三四五六七八九十'.indexOf(c)));
  text=text.replace(/^([一-龥]+)\s*(\d+(?:\.\d+)?\s*(?:克|千克|公斤|市?[斤两]|毫升|升|g|ml|kg))$/i,'$2 $1');
  const qty=/^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)|^(\d*\.?\d+)/.exec(text);
  let amount=null,unit='';
  if(qty) {
    text=text.slice(qty[0].length).trim();
    const n=qty[4]?Number(qty[4]):Number(qty[1]||0)+Number(qty[2])/Number(qty[3]);
    for(const [re,key,factor] of units) {
      if(!re.test(text)) continue;
      unit=key;text=text.replace(re,'').trim();
      if(n>0&&n*factor<=100000) amount=+(n*factor).toFixed(6);
      break;
    }
  }
  const query=text.split(/[,，(（]/)[0].replace(/^of /i,'').trim().slice(0,100);
  return {line,query,amount,unit};
}
export function matchUnit(food,row) {
  if(row.amount==null) return null;
  const unit=food.units.findIndex(([name])=>name.toLowerCase()===row.unit);
  return unit<0?null:{amount:row.amount,unit};
}

export function importer(ui,editor) {
  const {$,modal,api,openModal,submitForm,esc,showError,errorArea,customForm,portionText}=ui;
  return function start() {
    openModal('Import recipe',`<form class="importer"><p>Use a public recipe page with structured ingredients, or paste one ingredient per line. You’ll check every match.</p>
      <label>Recipe URL<input name="url" type="url" placeholder="https://…" maxlength="2048" autocomplete="off"></label>
      <small>The site will see a request from your server. Avoid private links. Pasted text stays in DoDiet.</small>
      <label>Or paste ingredients<textarea name="lines" rows="6" maxlength="24000" placeholder="150 g rice&#10;小白菜 80克&#10;1/2 cup milk"></textarea></label>
      ${errorArea}<button class="primary">Review ingredients</button></form>`);
    const form=$('.importer',modal);
    submitForm(form,async fields=>{
      const url=fields.get('url').trim(),text=fields.get('lines').trim();
      if(!!url===!!text) throw Error('Enter either a URL or ingredients.');
      const data=url?await api('import','POST',{url}):{ingredients:text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)};
      if(!form.isConnected) return;
      if(!data.ingredients.length||data.ingredients.length>100||data.ingredients.some(s=>s.length>240))
        throw Error('Use 1–100 ingredients with up to 240 characters each.');
      const rows=data.ingredients.map(parseLine);
      let index=0;
      function review() {
        const row=rows[index];
        if(!row) {
          const items=rows.flatMap(row=>row.chosen?[row.chosen]:[]);
          if(!items.length) return start();
          const servings=/^(\d+(?:\.\d+)?)(?:\s+servings?)?$/i.exec(data.hint||'')?.[1];
          return editor(true,null,{name:data.name,servings:servings||1,items,hint:data.hint,back:()=>{index=rows.length-1;review();}});
        }
        const back=()=>{if(index){index--;review();}else start();};
        openModal('Match ingredients',`<form class="match">
          <small>${index+1} of ${rows.length} · ${esc(data.name||'Imported recipe')}</small>
          <div class="source-line">${esc(row.line)}</div>
          <label>Search or substitute<input name="query" type="search" maxlength="100" value="${esc(row.query)}"></label>
          <div class="matches" role="status"></div>
          <button type="button" class="add-missing">Save a missing food</button>
          <div class="selection"></div>${errorArea}
          <div class="actions"><button type="button" data-skip>Omit line</button><button class="primary" disabled>Use portion</button></div>
          </form>`,back);
        const form=$('.match',modal),f=form.elements,results=$('.matches',form),selection=$('.selection',form);
        let seq=0,timer,food;
        function pick(item,old) {
          food=item;
          const match=old||matchUnit(food,row);
          selection.innerHTML=`<b>${esc(food.name)}</b>
            <small>${match?'Verify the suggested quantity and unit.':'Uncertain amount or unit. Enter a measured portion. No volume-to-weight conversion is assumed.'}</small>
            <div class="portion-fields"><label>Quantity<input name="amount" type="number" inputmode="decimal" step="any" min="0.001" max="100000" required value="${match?.amount??''}"></label>
              <label>Unit<select name="unit">${food.units.map(([n],i)=>`<option value="${i}" ${i===match?.unit?'selected':''}>${esc(n)}</option>`).join('')}</select></label></div><small data-weight></small>`;
          const update=()=>{$('[data-weight]',form).textContent=Number(f.amount.value)>0?
            portionText({food,amount:+f.amount.value,unit:+f.unit.value}):'';};
          f.amount.oninput=f.unit.onchange=update;
          update();
          $('.primary',form).disabled=false;
          results.replaceChildren();
        }
        async function search() {
          const token=++seq;
          try {
            const list=(await api('foods?ingredients=1&q='+encodeURIComponent(row.query))).filter(f=>!f.supplement).slice(0,15);
            if(!form.isConnected||token!==seq) return;
            results.innerHTML=list.map((food,i)=>`<button type="button" data-match="${i}"><span class="plan-name">
              <b>${esc(food.name)}</b><small>${food.localName?esc(food.localName)+' · ':''}${food.revision?'My foods':'USDA'} · ${food.kcal} kcal / ${food.base} ${food.measure||'g'}</small></span></button>`).join('')||'<p>No match. Adjust the search or add this food.</p>';
            results.querySelectorAll('button').forEach(b=>b.onclick=()=>pick(list[b.dataset.match]));
          } catch(e){showError(e,form);}
        }
        f.query.oninput=()=>{
          seq++;clearTimeout(timer);row.query=f.query.value;food=null;selection.replaceChildren();
          $('.primary',form).disabled=true;results.textContent='Looking up…';timer=setTimeout(search,160);
        };
        f.query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();clearTimeout(timer);search();}};
        $('.add-missing',form).onclick=()=>customForm(null,null,null,{name:row.query},review,saved=>{
          row.query=saved.name;row.chosen=null;review();
        });
        $('[data-skip]',form).onclick=()=>{row.chosen=null;index++;review();};
        submitForm(form,()=>{
          if(!food) throw Error('Choose a food first.');
          row.chosen={food,amount:+f.amount.value,unit:+f.unit.value};index++;review();
        });
        if(row.chosen) pick(row.chosen.food,row.chosen);
        else search();
      }
      review();
    });
  };
}
