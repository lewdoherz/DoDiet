import {shift,validDay,micro,nutrients} from './shared.js';
import {metrics,nutrition,body,panels,period,daysBetween,unitFor,reading,incomplete,targetFor,stats,series} from './metrics.js';

const modes={'7':'7 days','30':'30 days',week:'Week',month:'Month',year:'Year',custom:'Custom'};
const windows=[1,7,14,30];
const checks=v=>v?'checked':'';
const selected=(a,b)=>a===b?'selected':'';
const mod=(n,i)=>Math.round(n*10**i)/10**i;

import {extraMetrics} from './well.js';
import {review} from './review.js';
export function insights(ui) {
  const {energy,download,$,modal,esc,icon,fmt,dateText,errorArea,notify,api,render,openModal,submitForm,day,diary,today}=ui,exploreTools=review(ui);
  let dynamic=[];
  function clear(){
    for(const k of dynamic)delete metrics[k];
    dynamic=[];$('#print-stage')?.remove();
  }
  let source='all',tab='Dashboard',mode='7',custom,anchor,linked,metric='kcal',smooth=1,focusHistory=false;
  function history(k,date,filter='all') {
    source=filter;
    metric=k;anchor=linked=date;smooth=1;mode='30';focusHistory=true;
    if(location.hash==='#trends')return render();
    location.hash='trends';
  }
  const endpoint=date=>{
    if(date!==linked){anchor=date;linked=date;}
    const [from,to]=mode==='custom'?custom:period(anchor,mode);
    return 'report?from='+(validDay(from)?from:'1900-01-01')+'&to='+to+'&source='+source;
  };
  function show(main,{days,layout,imperial,latest,wellness}) {
    clear();
    const added=extraMetrics(wellness);
    dynamic=Object.keys(added);Object.assign(metrics,added);
    if(!metrics[metric])metric='kcal';
    const first=days[0].day,last=days.at(-1).day,only=layout.completeOnly;
    const completed=days.filter(d=>d.details.complete).length;
    const logged=days.filter(d=>d.count).length;
    const unit=k=>unitFor(k,imperial);
    const value=(n,k)=>n==null?'—':number(n/unit(k).scale,k)+' '+unit(k).unit;
    const number=(n,k)=>n>0 && n<.001?'<0.001':fmt(n,micro[k]?3:metrics[k][1]==='kcal'||k==='water'&&!imperial?0:2);
    const label=d=>dateText(d,{dateStyle:'medium'});
    const periodLabel=first===last?label(first):dateText(first,first.slice(0,4)===last.slice(0,4)?undefined:{dateStyle:'medium'})+' – '+label(last);
    const metricOptions=k=>Object.keys(metrics).map(x=>`<option value="${x}" ${selected(x,k)}>${esc(metrics[x][0])} (${esc(unit(x).unit)})</option>`).join('');
    const smoothing=w=>windows.map(n=>`<option value="${n}" ${selected(n,w)}>${n===1?'Daily':n+'-day mean'}</option>`).join('');
    const plots=[];
    const detail=(d,k)=>reading(d,k,only)==null?(nutrition.includes(k)&&d.count?'Unreported':'—'):
      esc(value(reading(d,k,only),k))+(incomplete(d,k)?' · partial':'');
    const tone=i=>['jade','indigo','copper'][i];
    function graph({keys,window=1,style='line'},withTarget=false) {
      const tracks=keys.map((k,i)=>({k,color:tone(i),...unit(k),
        points:series(days,k,window,only).map(v=>v==null?null:v/unit(k).scale)}));
      const any=tracks.some(t=>t.points.some(v=>v!=null));
      const target=withTarget?days.map(d=>targetFor(d,keys[0])):[];
      const goals=target.some(v=>v!=null);
      const units=[...new Set(tracks.map(t=>t.unit))];
      const legend=`<div class="series-key">${tracks.map((t,i)=>`<span class="${t.color}">${esc(t.name)} · ${esc(t.unit)}${units.length>1?(i?' (R)':' (L)'):''}</span>`).join('')}${goals?'<span class="refline">Target</span>':''}</div>`;
      if(!any) return legend+`<div class="empty-plot">${icon('trend',26)}<span>${only?'No eligible readings. Check complete days or change the filter.':'No readings in this range. Add a record in Diary or change dates.'}</span></div>`;
      const bar=style==='bar',n=days.length;
      const width=matchMedia('(max-width: 480px)').matches?318:430;
      const left=47,right=width-(units.length>1?47:12),height=135,top=14,bottom=top+height;
      const step=(right-left)/n;
      const x=i=>mod(left+step*(i+.5),2);
      const scales=units.map(u=>{
        const known=tracks.filter(t=>t.unit===u).flatMap(t=>t.points).filter(Number.isFinite);
        if(goals) known.push(...target.filter(Number.isFinite));
        if(!known.length) return null;
        const min=Math.min(...known),max=Math.max(...known);
        const margin=Math.max((max-min)*.12,Math.max(Math.abs(min),Math.abs(max))*(['kg','lb'].includes(u) ? .002 : .015),.00001);
        const low=bar?Math.min(0,min-margin):min<0?min-margin:Math.max(0,min-margin);
        const high=max===0&&min===0?1:bar?Math.max(0,max+margin):max+margin;
        const power=10**Math.floor(Math.log10((high-low)/4));
        const tick=[1,1.5,2,2.5,3,4,5,6,8,10,12,15].map(m=>m*power)
          .find(t=>(Math.floor(low/t)+4)*t>=high);
        const start=Math.floor(low/tick)*tick;
        const size=4*tick;
        return {start,size,y:v=>mod(bottom-(v-start)/size*height,2)};
      });
      const axes=Array.from({length:5},(_,i)=>{
        const y=bottom-i*height/4;
        return `<path class="grid" d="M${left} ${y}H${right}"/>`+scales.map((axis,j)=>{
          if(!axis)return '';
          const a=axis.start+axis.size*i/4;
          const text=Math.abs(a)>9999||a!==0&&Math.abs(a)<.001?a.toExponential(1):Number(a.toPrecision(4));
          return `<text class="${tone(j)}" x="${j?right+6:left-6}" y="${y+4}" text-anchor="${j?'start':'end'}">${text}</text>`;
        }).join('');
      }).join('');
      function line(values,y,goal=false,key) {
        let path='';
        values.forEach((v,i)=>{
          if(v==null) return;
          if(goal) {
            path+=`${values[i-1]==null?'M':'L'}${x(i)-step/2} ${y(v)}H${x(i)+step/2}`;
          } else {
            const restart=key==='projected' && days[i-1]?.targets.plan?.start!==days[i].targets.plan?.start;
            path+=`${values[i-1]==null||restart?'M':'L'}${x(i)} ${y(v)}`;
          }
        });
        return `<path class="${goal?'goal-path':'trace'}" d="${path}"/>`;
      }
      const traces=tracks.map((t,j)=>{
        const scale=scales[units.indexOf(t.unit)];
        if(!scale) return '';
        const y=scale.y;
        const size=Math.min(22,step*.76/tracks.length);
        return `<g class="${t.color}">${bar?'':line(t.points,y,false,t.k)}${t.points.map((v,i)=>{
          if(v==null) return '';
          const partial=window===1 && incomplete(days[i],t.k);
          const tip=`<title>${label(days[i].day)} · ${esc(t.name)} ${esc(number(v,t.k))} ${esc(t.unit)}${partial?' · partial':''}</title>`;
          const cx=x(i)+size*(j-(tracks.length-1)/2);
          return bar?`<rect class="${partial?'partial':''}" x="${cx-size*.46}" y="${Math.min(y(0)-Number(v===0),y(v))}" width="${size*.92}" height="${Math.max(1,Math.abs(y(0)-y(v)))}" rx="${Math.min(size/4,3)}">${tip}</rect>`:
            `<circle class="${partial?'partial':''}" cx="${x(i)}" cy="${y(v)}" r="${n>70?1.3:n>15?2.6:3.8}">${tip}</circle>`;
        }).join('')}</g>`;
      }).join('');
      const ticks=Array.from({length:Math.min(n,4)},(_,i)=>Math.round(i*(n-1)/(Math.min(n,4)-1||1)));
      const dates=ticks.map(i=>{
        const opts=n>365?{month:'short',year:'2-digit'}:{month:'short',day:'numeric'};
        return `<text x="${x(i)}" y="${bottom+20}" text-anchor="${i===0&&n>1?'start':i===n-1&&n>1?'end':'middle'}">${dateText(days[i].day,opts)}</text>`;
      }).join('');
      const id=plots.length;
      const info=i=>`<button data-open-day="${days[i].day}">${dateText(days[i].day)} ${icon('chevron-right',13)}</button>${tracks.map(t=>
        `<b class="${t.color}">${t.points[i]==null?'—':esc(number(t.points[i],t.k))+' '+esc(t.unit)+(window===1&&incomplete(days[i],t.k)?'*':'')}</b>`).join('')}${goals?' <small>/ '+esc(value(target[i],keys[0]))+'</small>':''}`;
      const index=days.findLastIndex((_,i)=>tracks.some(t=>t.points[i]!=null));
      plots.push({keys,x,left,width,step,info,index});
      return legend+`<div class="plot" data-plot="${id}">
        <svg viewBox="0 0 ${width} 178" class="chart ${keys[0]}" role="slider" aria-label="Inspect ${esc(tracks.map(t=>t.name).join(' and '))} by date" tabindex="0" aria-valuemin="1" aria-valuemax="${n}">
        ${axes}${dates}${days.map((d,i)=>d.annotation?.caption?`<path class="annotation" d="M${x(i)-4} 2h8l-4 8Z"/>`:'').join('')}${scales[0]?.start<0 && scales[0].start+scales[0].size>=0?`<path class="zero-line" d="M${left} ${scales[0].y(0)}H${right}"/>`:''}${traces}${goals?line(target,scales[0].y,true):''}
        <path class="guide" d="M${x(index)} ${top}V${bottom}"/></svg>
        <div class="readout">${info(index)}</div><button class="note-day" data-note></button></div>`+
        (window!==1?`<small>Trailing ${window} days · reported values in range only. Weight paths keep their own time scale.</small>`:'')+
        (window===1 && keys.some(k=>days.some(d=>incomplete(d,k)))?'<small>* Lighter marks show partial totals.</small>':'');
    }

    const charts=layout.charts;
    const saved=(c,i)=>`<section class="card insight"><div class="row"><h2>${esc(c.name)}</h2>
      <button class="small-btn" data-edit-chart="${i}" aria-label="Edit ${esc(c.name)}">${icon('pencil',17)}</button></div>
      ${graph(c)}</section>`;
    function gaps(full) {
      const rows=nutrition.map(k=>{
        const matched=days.filter(d=>(!only||d.details.complete)&&d.targets.maxima?.[k]!=null && reading(d,k)!=null && !incomplete(d,k));
        const high=matched.filter(d=>reading(d,k)>d.targets.maxima[k]+1e-9);
        return {k,...stats(days,k,only),limits:matched.length,high:high.length};
      });
      const list=full?rows:rows.filter(r=>r.goals).sort((a,b)=>a.percent-b.percent).slice(0,5);
      return `<section class="card insight report-list"><h2>${full?'Nutrition report':'Nutrient goals'}</h2>
        <p>${full?'Average intake per fully reported day. Coverage counts those days out of eligible dates. Only dates with a goal count toward the comparison.':'Lowest intake relative to saved goals. Open Reports for coverage.'}</p>
        ${list.map(r=>`<button class="report-item" data-key="${r.k}">
          <span>${metrics[r.k][0]}<small>${r.count}/${r.eligible} days${r.partial?' · '+r.partial+' partial':''}</small></span>
          <span>${esc(value(r.mean,r.k))}<small>${r.goals?fmt(r.percent,1)+'% of goal':'No comparison'}</small></span>
          ${r.goals?`<progress max="100" value="${Math.min(100,r.percent)}" aria-label="${metrics[r.k][0]} goal"></progress>
            ${full?`<small>Below goal on ${r.below} of ${r.goals} matched days${r.below?' · mean gap on those days '+esc(value(r.gap,r.k)):''}</small>`:''}`:''}
          ${full&&r.limits?`<small>Above limit on ${r.high} of ${r.limits} matched days</small>`:''}
        </button>`).join('')||'<p>No fully reported days with saved targets.</p>'}
        <small>Gaps compare your logs with personal targets. They cannot establish a nutritional deficiency.</small></section>`;
    }
    function measures() {
      return `<section class="card insight"><h2>Measurements</h2><p>Latest in range · change since first reading</p>${Object.keys(body).map(k=>{
        const list=days.filter(d=>(!only||d.details.complete)&&reading(d,k,only)!=null);
        const d=list.at(-1);
        if(!d) return '';
        const diff=reading(d,k,only)-reading(list[0],k);
        return `<button class="body-row row" data-key="${k}"><span>${metrics[k][0]}<small>${label(d.day)}</small></span>
          <span>${esc(value(reading(d,k,only),k))}<small>${list.length===1?'First reading':(diff>0?'+':'')+esc(value(diff,k))}</small></span></button>`;
      }).join('')||'<p>Add a reading with Body in the diary to see changes here.</p>'}</section>`;
    }
    function progress() {
      const p=days.at(-1).targets.plan;
      if(!p) return `<section class="card insight goal"><h2>Weight goal</h2><p>Compare your recorded weight with an optional plan. Preview a weekly rate and see its energy estimate before saving.</p>
        <a class="outline" href="#targets">${icon('target',18)} Set a Goal Rate</a></section>`;
      const current=latest?.kg??p.current,dir=Math.sign(p.goal-p.current);
      const percent=dir?100*(current-p.current)/(p.goal-p.current):100;
      const done=dir?percent>=100:Math.abs(current-p.goal)<.001;
      const left=(p.goal-current)*Math.sign(p.rate);
      const wait=p.rate && left>0?Math.ceil(7*left/Math.abs(p.rate)):0;
      const eta=wait && wait<=36525?shift(latest?.day??p.start,wait):null;
      return `<section class="card insight goal"><div class="row"><h2>Weight goal</h2><a href="#targets">Review ${icon('chevron-right',16)}</a></div>
        <p>${latest?'Recorded '+label(latest.day):'Starting weight · '+label(p.start)}</p>
        <div class="row weight-tile"><strong>${esc(value(current,'weight'))}</strong>${icon('arrow-right')}<b>${esc(value(p.goal,'weight'))}</b></div>
        <progress aria-label="Weight progress" value="${Math.max(0,Math.min(percent,100))}" max="100"></progress>
        <p>${done?'Goal reached · review your energy target':!p.rate?'Maintaining':(p.rate<0?'Lose ':'Gain ')+esc(value(Math.abs(p.rate),'weight'))+'/week'+(p.date?' · original forecast '+label(p.date):'')}</p>
        ${!done&&latest&&eta&&validDay(eta)&&eta!==p.date?`<small>${eta<last?'Forecast passed. Review your plan and latest weight.':'From the last reading at the same rate · '+label(eta)+'. The saved path is unchanged.'}</small>`:''}
        <b>${fmt(p.baseline)} ${p.adjustment<0?'−':'+'} ${fmt(Math.abs(p.adjustment))} = ${fmt(p.target)} kcal/day</b>
        ${days.at(-1).targets.exerciseCredit?`<small>Exercise adds ${fmt(days.at(-1).targets.exerciseCredit)} kcal to this base target for ${label(last)}.</small>`:''}
        ${days.at(-1).targets.schedule?`<small>Base estimate above. The scheduled target on ${label(days.at(-1).day)} is ${fmt(days.at(-1).targets.kcal)} kcal.</small>`:''}
        <small>Progress uses all weigh-ins since ${label(p.start)}. Updates never change targets automatically.</small></section>`;
    }
    function average(k) {
      const s=stats(days,k,only);
      return `<strong class="mean">${esc(value(s.mean,k))}</strong><small>Daily average · ${s.count} days${s.partial?' · '+s.partial+' partial excluded':''}</small>`;
    }
    function panel(k) {
      if(k==='wellbeing'||k==='scores'){
        const keys=k==='wellbeing'?['bio_sleep','bio_mood']:['score_Vitamins','score_Minerals','score_Electrolytes','score_Personal'];
        return `<section class="card insight"><h2>${panels[k]}</h2>
          <p>${k==='scores'?'Daily coverage varies. Tap a score for goal counts.':'Sleep by wake date and mood by daily average.'}</p>
          ${graph({keys:keys.slice(0,2)})}
          ${keys.map(key=>`<button class="body-row row" data-key="${key}">${metrics[key][0]}<span>${esc(value(stats(days,key,only).mean,key))}</span></button>`).join('')}</section>`;
      }
      if(k==='balance') return `<section class="card insight balance-panel">
        <div class="row"><h2>Energy balance</h2><button class="small-btn" data-key="balance" aria-label="Explore energy balance">${icon('chevron-right',19)}</button></div>
        ${average('balance')}
        <p>Intake minus estimated expenditure. Negative means deficit. ${only?'Complete days only.':'Open days can understate intake.'}</p>
        ${graph({keys:['kcal','spent']})}
        <div class="row"><button data-review class="outline">Daily details</button><button data-baseline class="outline">Maintenance</button></div></section>`;
      if(k==='projection') return `<section class="card insight projection-panel">
        <div class="row"><h2>Weight &amp; projection</h2><button class="small-btn" data-key="projected" aria-label="Explore projection">${icon('chevron-right',19)}</button></div>
        <p>Saved Goal Rate plans end at their forecast date or replacement. A flat path means maintenance.</p>
        ${graph({keys:['weight','projected','smoothed']})}
        <small>Mean uses at least two weigh-ins in the last seven calendar days, only on measured dates. Gaps stay blank. The path is a planning estimate.</small></section>`;
      if(k==='balanceReport') return `<section class="card insight"><h2>Daily deficit or surplus</h2>
        ${graph({keys:['balance'],style:'bar'})}
        <p>Daily means · each metric uses available observations. Completed fasts count on the end date.</p>
        ${['spent','resting','usual','extra','credit','balance','remaining','fastHours'].map(key=>{
          const s=stats(days,key,only);
          return `<button class="body-row row" data-key="${key}"><span>${metrics[key][0]}<small>${s.count} of ${s.eligible} days</small></span><span>${esc(value(s.mean,key))}</span></button>`;
        }).join('')}</section>`;
      if(k==='goal')return progress();
      if(k==='body')return measures();
      if(k==='gaps')return gaps(false);
      if(k==='macros')return `<section class="card insight"><h2>Macronutrients</h2><p>Daily average · select a nutrient to explore</p>
        ${nutrients.slice(1).map(k=>{
          const data=stats(days,k,only);
          return `<button class="macro-link ${k}" data-key="${k}"><div class="row">${metrics[k][0]}<span>${esc(value(data.mean,k))}</span></div>
           <progress max="100" value="${Math.min(data.percent??0,100)}"></progress><small>${data.goals?fmt(data.percent)+'% of goal':'No comparison'}</small></button>`;
        }).join('')}</section>`;
      const key=k==='water'?k:'kcal';
      return `<section class="card insight"><div class="row"><h2>${panels[k]}</h2>
        <button class="small-btn" data-key="${k==='compare'?'weight':key}" aria-label="Explore ${panels[k]}">${icon('chevron-right',19)}</button></div>
        ${k==='compare'?graph({keys:['weight','kcal']}):average(key)+graph({keys:[key],style:'bar'},key==='kcal')}</section>`;
    }

    function content() {
      if(tab==='Reports') return `<div class="insight-grid"><div>${gaps(true)}</div><div class="card-stack">
        ${panel('balance')}${panel('balanceReport')}${panel('projection')}${panel('energy')}${measures()}${panel('water')}</div></div>`;
      if(tab==='Charts') return `<div class="row chart-title"><h2>My charts</h2><button data-new class="primary">${icon('plus',18)} New chart</button></div>
        <div class="insight-grid">${charts.map(saved).join('')}
        <section class="card insight blank-chart"><h2>Compare two metrics</h2><p>Pair weight with energy, water with sodium, or any two measurements. Each chart can have its own smoothing window.</p>
        <button class="outline" data-pair>Weight &amp; calories ${icon('plus',16)}</button></section></div>`;
      const size=(k,html)=>layout.wide?.includes(k)?`<div class="wide-card">${html}</div>`:html;
      const pinned=charts.map((c,i)=>c.pin?size('chart'+i,saved(c,i)):'').join('');
      return `<div class="insight-grid">${pinned}${layout.panels.map(k=>size(k,panel(k))).join('')||(!pinned?'<p>Choose Customize to show panels, or pin a chart.</p>':'')}</div>`;
    }
    const calendar=`<div class="row report-calendar"><button data-step="-1" aria-label="Previous period">${icon('chevron-left')}</button>
      <button data-range>${icon('calendar-days',17)}${periodLabel}${icon('chevron-down',14)}</button>
      <button data-step="1" aria-label="Next period">${icon('chevron-right')}</button></div>`;
    main.innerHTML=`<div class="heading"><h1>Trends</h1>
      <button class="outline" data-export>${icon('downfile',18)} Export</button>
      <button class="outline" data-customize>${icon('sliders-horizontal',18)} Customize</button></div>
      <div class="view-switch">${['Dashboard','Charts','Reports'].map(t=>`<button aria-pressed="${tab===t}" data-tab="${t}">${t}</button>`).join('')}</div>
      <section class="report-tools card"><div class="periods">${Object.entries(modes).map(([m,label])=>
        `<button data-period="${m}" aria-pressed="${mode===m}">${label}</button>`).join('')}</div>${calendar}
        <div class="row"><small>${logged} of ${days.length} days logged. ${completed} complete.</small>
        <label class="active-check"><input type="checkbox" name="completeOnly" ${checks(only)}>Complete days only</label></div>
        <label class="source-filter">Nutrition source<select name="source">${Object.entries({all:'All entries',foods:'Foods only',supplements:'Supplements only'}).map(([k,l])=>`<option value="${k}" ${selected(k,source)}>${l}</option>`).join('')}</select></label>
        ${source==='all'?'':'<small>Energy balance and exports include all entries. Targets remain daily totals.</small>'}
      </section>
      <div class="v-actions report-extras"><button data-analyse>Compare &amp; explore</button><button data-print>Print / PDF</button></div>
      ${content()}
      <section class="insight card explorer">
        <h2>Explore daily history</h2>
        <div class="fields"><select aria-label="Metric">${metricOptions(metric)}</select>
          <select aria-label="Smoothing">${smoothing(smooth)}</select></div>
        ${average(metric)}${graph({keys:[metric],style:'bar',window:smooth},nutrition.includes(metric)&&smooth===1)}
        <p>Means use fully reported observations only. A dash indicates missing data. Choose a date to open its diary.</p>
        <details class="daily-values"><summary>Daily values and targets</summary>
        ${days.toReversed().filter(d=>!only||d.details.complete).map(d=>`<button class="row trend-day" data-open-day="${d.day}">
          ${label(d.day)}<span>${detail(d,metric)}${targetFor(d,metric)!=null?' / '+esc(value(targetFor(d,metric),metric)):''} ${icon('chevron-right',15)}</span></button>`).join('')||'<p>No complete days.</p>'}
        </details>
      </section>`;
    $('[name=source]',main).onchange=e=>{source=e.target.value;render();};
    if(focusHistory) {
      focusHistory=false;
      $('.daily-values',main).open=true;
      $('.explorer',main).scrollIntoView({block:'start'});
    }
    main.querySelectorAll('[data-plot]').forEach(root=>{
      const {info,index,step,left,width,x}=plots[root.dataset.plot],svg=$('svg',root);
      let cursor=index;
      function move(i) {
        cursor=Math.max(0,Math.min(days.length-1,i));
        const out=$('.readout',root);
        out.innerHTML=info(cursor);
        svg.setAttribute('aria-valuenow',cursor+1);
        svg.setAttribute('aria-valuetext',label(days[cursor].day)+' '+out.textContent);
        $('.guide',svg).setAttribute('d','M'+x(cursor)+' 14V149');
        const d=days[cursor],note=$('[data-note]',root);
        const coverage=plots[root.dataset.plot].keys.filter(k=>d.coverage[k]).map(k=>d.coverage[k].join('/')+' goals');
        note.textContent=[...coverage,d.annotation?.caption?'◆ '+d.annotation.caption:'+ Annotate '+dateText(d.day)].join(' · ');
        note.onclick=()=>exploreTools.annotation(d);
        out.querySelector('button').onclick=()=>diary(days[cursor].day);
      }
      function scrub(e) {
        const r=svg.getBoundingClientRect();
        move(Math.floor(((e.clientX-r.left)*width/r.width-left)/step));
      }
      move(index);
      svg.onpointerdown=scrub;
      svg.onpointermove=e=>{if(e.pointerType==='mouse'||e.buttons) scrub(e);};
      svg.onkeydown=e=>{
        const key={ArrowLeft:cursor-1,ArrowRight:cursor+1,Home:0,End:days.length-1}[e.key];
        if(key!=null){e.preventDefault();move(key);}
      };
    });
    const bind=(selector,fn)=>main.querySelectorAll(selector).forEach(b=>b.onclick=()=>fn(b.dataset));
    const redraw=()=>show(main,{days,layout,imperial,latest,wellness});
    const explore=()=>{
      redraw();
      $('.explorer',main).scrollIntoView({block:'start'});
    };
    bind('[data-tab]',d=>{tab=d.tab;redraw();});
    const ctx={days,only,imperial,metric,metricOptions,source,value,label,unit,periodLabel};
    bind('[data-analyse]',()=>exploreTools.analyse(ctx));
    bind('[data-print]',()=>exploreTools.print(ctx));
    bind('[data-review]',()=>energy.open(last));
    bind('[data-baseline]',()=>energy.open(last,'adaptive'));
    bind('[data-key]',d=>{metric=d.key;smooth=1;explore();});
    bind('.trend-day',d=>diary(d.openDay));
    $('[aria-label="Metric"]',main).onchange=e=>{metric=e.target.value;explore();};
    $('[aria-label="Smoothing"]',main).onchange=e=>{smooth=+e.target.value;explore();};
    function chooseRange() {
      openModal('Report dates',`<form><label>From<input type="date" required name="from" value="${first}"></label>
        <label>Through<input type="date" required name="to" value="${last}"></label>
        <small>Both dates included. Choose up to 3,660 days.</small>${errorArea}
        <button class="primary">Show range</button><button class="outline" type="button">Last 7 days through today</button></form>`);
      $('.outline',modal).onclick=()=>{anchor=today();mode='7';modal.close();render();};
      submitForm($('form',modal),fields=>{
        const a=fields.get('from'),b=fields.get('to');
        if(!validDay(a)||!validDay(b)||a>b||daysBetween(a,b)>=3660)throw Error('Check dates and range length.');
        custom=[a,b];anchor=b;mode='custom';modal.close();render();
      });
    }
    bind('[data-range]',chooseRange);
    bind('[data-period]',d=>{
      if(d.period==='custom')return chooseRange();
      mode=d.period;render();
    });
    bind('[data-step]',d=>{
      const next=d.step==='1',start=shift(first,days.length*(next?1:-1)),end=shift(last,days.length*(next?1:-1));
      const adjacent=next?shift(last,1):shift(first,-1);
      const calendar=['week','month','year'].includes(mode);
      if(!validDay(adjacent)||(!calendar&&(!validDay(start)||!validDay(end))))return notify('End of supported calendar');
      anchor=calendar?adjacent:end;
      if(mode==='custom')custom=[start,end];
      render();
    });
    async function save(patch) {
      await api('dashboard','PUT',{...layout,...patch});
      modal.close();await render();
    }
    $('[name="completeOnly"]',main).onchange=async e=>{
      const b=e.target;b.disabled=true;
      try {await save({completeOnly:b.checked});} catch(err){b.checked=only;b.disabled=false;notify(err.message);}
    };
    bind('[data-export]',()=>{
      const path='/api/export?from='+first+'&amp;to='+last+'&amp;format=';
      openModal('Export diary',`<p>${periodLabel} · Includes every day, even incomplete days, plus private chart notes, custom metrics, measurements, activities and completed fasts. Store downloads securely.</p>
        <div class="export-options"><a class="outline" download href="${path}csv">CSV · daily rows</a>
        <a class="outline" download href="${path}json">JSON · with food details</a></div>
        <small>Metric units. For a restorable backup use your encrypted snapshots.</small>`);
      modal.querySelectorAll('a[download]').forEach(a=>a.onclick=e=>{e.preventDefault();download(a);});
    });
    bind('[data-customize]',()=>{
      const toggle=(name,k,label,on)=>`<label class="active-check"><input type="checkbox" name="${name}" value="${k}" ${checks(on)}>${esc(label)}</label>`;
      const sets={Nutrition:['macros','scores','gaps','energy','water'],Weight:['projection','goal','balance','body','compare'],Health:['wellbeing','body','water','scores']};
      const order=[...new Set([...layout.panels,...Object.keys(panels)])];
      const wide=k=>toggle('wide',k,'Wide',layout.wide?.includes(k));
      openModal('Customize dashboard',`<form class="layout-form">
        <div class="v-actions">${Object.keys(sets).map(k=>`<button type="button" data-set="${k}">${k}</button>`).join('')}</div>
        <small>Choose a preset or move cards with the arrows. Wide uses two columns on desktop. Pins appear first.</small>
        <section class="card-order">${order.map(k=>`<div class="v-order" data-card="${k}">${toggle('panels',k,panels[k],layout.panels.includes(k))}${wide(k)}
          <button type="button" data-up aria-label="Move ${panels[k]} up">↑</button><button type="button" data-down aria-label="Move ${panels[k]} down">↓</button></div>`).join('')}</section>
        ${charts.length?`<h3>Pinned charts</h3><section>${charts.map((c,i)=>`<div class="v-order">${toggle('pins',i,c.name,c.pin)}${wide('chart'+i)}</div>`).join('')}</section>`:''}
        ${errorArea}<button class="primary">Save dashboard</button></form>`);
      const list=$('.card-order',modal);
      modal.querySelectorAll('[data-set]').forEach(b=>b.onclick=()=>{
        const keys=sets[b.dataset.set];
        for(const card of [...list.children])$('[name=panels]',card).checked=keys.includes(card.dataset.card);
        for(const k of keys.toReversed())list.prepend($('[data-card="'+k+'"]',list));
      });
      for(const card of list.children){
        $('[data-up]',card).onclick=()=>card.previousElementSibling?.before(card);
        $('[data-down]',card).onclick=()=>card.nextElementSibling?.after(card);
      }
      submitForm($('form',modal),async fields=>{
        const pins=fields.getAll('pins');
        await save({wide:fields.getAll('wide'),panels:fields.getAll('panels'),charts:charts.map((c,i)=>({...c,pin:pins.includes(String(i))}))});
        if(tab!=='Dashboard'){tab='Dashboard';await render();}
      });
    });
    function edit(i) {
      const existing=charts[i],c=existing||{name:i===-2?'Weight & calories':'',keys:i===-2?['weight','kcal']:['kcal'],window:1,pin:true};
      openModal(existing?'Edit chart':'New chart',`<form class="chart-editor">
        <label>Chart name<input name="title" maxlength="60" value="${esc(c.name)}" placeholder="My comparison" required></label>
        <label>First metric<select name="firstKey">${metricOptions(c.keys[0])}</select></label>
        <label>Second metric<select name="secondKey"><option value="">None</option>${metricOptions(c.keys[1])}</select></label>
        <div class="fields"><label>Style<select name="style"><option value="line">Lines</option><option value="bar" ${selected('bar',c.style)}>Bars</option></select></label>
        <label>Values<select name="smooth">${smoothing(c.window)}</select></label></div>
        <small>Different units use separate axes. Missing readings leave gaps.</small>
        <label class="active-check"><input name="pin" type="checkbox" ${checks(c.pin)}>Pin to dashboard</label>${errorArea}
        <button class="primary">Save chart</button>${existing?'<button type="button" class="remove">Remove chart</button>':''}</form>`);
      submitForm($('form',modal),fields=>{
        const next=charts.slice();
        next[existing?i:charts.length]={name:fields.get('title'),keys:[fields.get('firstKey'),fields.get('secondKey')].filter(Boolean),
          window:+fields.get('smooth'),style:fields.get('style'),pin:fields.has('pin')};
        return save({charts:next});
      });
      if(existing) $('.remove',modal).onclick=()=>{
        openModal('Remove chart?',`<form><p>Remove ${esc(c.name)} from Charts and Dashboard? All readings stay in the diary.</p>${errorArea}<button class="primary danger">Delete chart</button></form>`,()=>edit(i));
        submitForm($('form',modal),()=>save({charts:charts.filter((_,index)=>index!==i),wide:(layout.wide??[]).filter(k=>k!=='chart'+i).map(k=>k.startsWith('chart')&&+k.slice(5)>i?'chart'+(+k.slice(5)-1):k)}));
      };
    }
    bind('[data-new]',()=>edit(-1));
    bind('[data-pair]',()=>edit(-2));
    bind('[data-edit-chart]',d=>edit(+d.editChart));
  }
  return {endpoint,show,history,clear};
}
