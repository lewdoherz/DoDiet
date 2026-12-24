import {reading,incomplete,stats,targetFor,body} from './metrics.js';
import {shift,validDay} from './shared.js';
import {regression} from './well.js';

const weekdays=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const week=d=>new Date(d.day+'T00:00Z').getUTCDay();
const usable=(d,k,only)=>only&&!d.details.complete||incomplete(d,k)?null:reading(d,k,only);
export function review(ui) {
  const {$,esc,openModal,modal,errorArea,submitForm,api,render,diary,fmt,mealName}=ui;
  function annotation(d) {
    openModal('Chart note',`<form><label>${d.day}<input name="caption" maxlength="140" value="${esc(d.annotation?.caption??'')}"></label>
      <small>One private caption per date, shared across your charts. Save an empty note to clear it.</small>${errorArea}<button class="primary">Save note</button></form>`);
    submitForm($('form',modal),async f=>{
      await api('annotations','PUT',{day:d.day,revision:d.annotation?.revision??0,caption:f.get('caption')});
      modal.close();await render();
    });
  }
  function scatter(points,xLabel,yLabel,interactive=true) {
    const fit=regression(points);
    if(!fit.n)return '<p>No matching observations.</p>';
    function scale(i,start,end) {
      const values=points.map(p=>p[i]),lo=Math.min(...values),hi=Math.max(...values);
      return {lo,hi,map:v=>lo===hi?(start+end)/2:start+(end-start)*(v-lo)/(hi-lo)};
    }
    const x=scale(0,49,279),y=scale(1,145,16);
    const tick=v=>Number(v.toPrecision(4));
    const line=fit.slope==null?'':`<path d="M49 ${y.map(fit.slope*x.lo+fit.intercept)} L279 ${y.map(fit.slope*x.hi+fit.intercept)}" class="fit" clip-path="url(#fit-area)"/>`;
    return `<div class="v-scatter"><b>↑ ${esc(yLabel)}</b>
      <svg viewBox="0 0 312 175" aria-label="${esc(yLabel)} by ${esc(xLabel)}">
      <defs><clipPath id="fit-area"><rect x="48" y="14" width="232" height="133"/></clipPath></defs>
      <path d="M45 10V149H286M45 80H286M45 15H286" class="axis"/>
      ${[...new Set([y.lo,y.hi])].map(t=>`<text text-anchor="end" x="41" y="${y.map(t)+3}">${tick(t)}</text>`).join('')}
      ${[...new Set([x.lo,x.hi])].map(t=>`<text text-anchor="middle" x="${x.map(t)}" y="165">${interactive?tick(t):points[t][2].slice(5)}</text>`).join('')}
      ${line}${points.map(([a,b,day])=>`<circle cx="${x.map(a)}" cy="${y.map(b)}" r="${points.length>100?2:4}" ${interactive?'data-jump="'+day+'"':''}><title>${day} · ${interactive?tick(a)+' / ':''}${tick(b)}</title></circle>`).join('')}</svg>
      <small>${esc(xLabel)} →</small></div>`;
  }
  function analyse(ctx) {
    const {only,source,unit,metricOptions,metric,value}=ctx;
    const end=ctx.days.at(-1).day;
    openModal('Compare & explore',`<div class="analysis v-stack">
      <label>Review through ${end}<select name="range"><option value="current">Selected range</option>
        <option value="7">Weekly · 7 days</option><option value="30">Monthly · 30 days</option></select></label>
      <div class="fields"><label>Horizontal<select name="x">${metricOptions(metric)}</select></label><label>Vertical<select name="y">${metricOptions(metric==='weight'?'kcal':'weight')}</select></label></div>
      <small>${only?'Complete days':'All days'} · ${source}. Averages use reported dates per metric. Partial totals stay out.</small>
      <section class="comparison v-stack"></section></div>`);
    const root=$('.analysis',modal),out=$('.comparison',root);
    let generation=0;
    async function draw(){
      const id=++generation;
      const n=$('[name=range]',root).value,x=$('[name=x]',root).value,y=$('[name=y]',root).value;
      const from=n==='current'?ctx.days[0].day:shift(end,1-Number(n));
      const load=async(a,b)=>validDay(a)&&validDay(b)?(await api('report?from='+a+'&to='+b+'&source='+source)).days:[];
      out.textContent='Comparing periods…';
      try {
        const days=n==='current'?ctx.days:await load(from,end);
        const before=await load(shift(from,-days.length),shift(from,-1));
        if(!days.length)throw Error('Outside the calendar.');
        if(generation!==id||!out.isConnected)return;
        const name=k=>unit(k).name+' · '+unit(k).unit;
        const scaled=(d,k)=>{const v=usable(d,k,only);return v==null?null:v/unit(k).scale;};
        const points=days.map(d=>[scaled(d,x),scaled(d,y),d.day]).filter(([a,b])=>a!=null&&b!=null);
        const fit=regression(points);
        const period=(title,range)=>`<div class="v-box"><b>${title}</b><small>${range.length?ctx.label(range[0].day)+' – '+ctx.label(range.at(-1).day):'No dates'}</small>${[x,y].map(k=>{
          const a=stats(range,k,only);
          return `<small>${esc(unit(k).name)}</small><strong>${esc(value(a.mean,k))}</strong><small>${a.count}/${a.eligible} days${a.goals?' · '+fmt(a.percent)+'% of goal':''}</small>`;
        }).join('')}</div>`;
        const values=days.map(d=>scaled(d,x)),known=values.filter(v=>v!=null);
        const low=Math.min(...known),high=Math.max(...known);
        const buckets=key=>{
          const totals={};let sum=0;
          for(const d of days)if(!only||d.details.complete)for(const [id,n] of Object.entries(d[key])){
            totals[id]=(totals[id]??0)+n;sum+=n;
          }
          return Object.keys(totals).sort().map(id=>{
            const fraction=sum?totals[id]/sum:null;
            return `<div class="n-row"><span>${esc(key==='meals'?mealName(id):id==='untimed'?'No time':id+':00')}<small>${fmt(totals[id])} kcal</small></span>
              ${fraction==null?'—':`<progress value="${fraction}" max="1"></progress>${fmt(fraction*100,1)}%`}</div>`;
          }).join('')||'<small>No entries.</small>';
        };
        const pattern=filter=>{
          const r=stats(days.filter(filter),x,only);
          return `<span>${esc(value(r.mean,x))} · ${r.count} days</span>`;
        };
        const trend=regression(values.map((v,i)=>[i,v]));
        out.innerHTML=`<h3>Daily means</h3><div class="score-grid">${period('Current',days)}${period('Previous',before)}</div>
          ${days.some(d=>['training','rest'].includes(d.targets.schedule))?`<div class="score-grid">${['training','rest'].map(k=>period(k==='training'?'Training':'Rest',days.filter(d=>d.targets.schedule===k))).join('')}</div>
          <small>Training and rest use the active target schedule. Other dates and overrides are outside those groups.</small>`:'<small>No training or rest targets here. Assign days in Targets → Target schedule for that comparison.</small>'}
          <h3>Same-day relationship</h3>${scatter(points,name(x),name(y))}
          <div class="v-title"><b>${fit.n} paired days</b><strong>Pearson r ${fit.r==null?'—':fmt(fit.r,3)}</strong></div>
          <small>Dots open the dated diary. The line fits observed points. A correlation cannot show cause. Fewer than three pairs or a constant value leave r blank.</small>
          <details><summary>Paired dates</summary>${points.map(([a,b,d])=>`<button class="n-row" data-jump="${d}">${d}<span>${fmt(a,3)} / ${fmt(b,3)}</span></button>`).join('')}</details>
          <h3>${esc(unit(x).name)} calendar</h3>
          <small>Daily fitted change · ${trend.slope==null?'—':fmt(trend.slope,4)+' '+esc(unit(x).unit)+'/day'} · ${known.length} dates. ${known.length?'Light to dark from '+fmt(low,3)+' to '+fmt(high,3)+'.':''} Missing dates are outlined.</small>
          <div class="heatmap">${weekdays.map(w=>`<small>${w}</small>`).join('')}${'<span></span>'.repeat(week(days[0]))}
          ${days.map((d,i)=>{
            const level=values[i]==null?0:low===high?3:Math.round(4*(values[i]-low)/(high-low))+1;
            const title=d.day+' · '+value(usable(d,x,only),x);
            return `<button class="heat-${level}" title="${esc(title)}" aria-label="${esc(title)}" data-jump="${d.day}">${i===0||d.day.endsWith('-01')?d.day.slice(5):Number(d.day.slice(-2))}${d.annotation?.caption?'◆':''}</button>`;
          }).join('')}</div>
          <h3>${esc(unit(x).name)} by weekday</h3><div>
          ${[...weekdays,'Weekdays','Weekend'].map((label,i)=>`<div class="n-row">${label}${pattern(d=>i<7?week(d)===i:[0,6].includes(week(d))===(i===8))}</div>`).join('')}</div>
          <h3>Share of logged calories</h3><div>${buckets('meals')}</div>
          <details><summary>By clock hour</summary>${buckets('hours')}</details>`;
        out.querySelectorAll('[data-jump]').forEach(b=>b.onclick=()=>{modal.close();diary(b.dataset.jump);});
      }catch(e){if(id===generation)out.textContent=e.message;}
    }
    root.onchange=draw;draw();
  }
  function print({days,only,metric,metricOptions,unit,value,source,periodLabel}){
    openModal('Print report',`<form class="print-options">
      <p>${periodLabel} · ${source} · ${only?'complete days':'all dates'}</p>
      <label>Template<select name="preset"><option>Progress review</option><option>Nutrition</option><option>Measurements</option></select></label>
      <label>Chart and daily history<select name="metric">${metricOptions(metric)}</select></label>
      <label class="active-check"><input name="chart" type="checkbox" checked> Include fitted trend</label>
      <label class="active-check"><input name="history" type="checkbox"> Include daily history and targets</label>
      <small>Private health information. No names, notes, photos or food lists. Review the selected metric and save securely using your device’s print dialog.</small>
      ${errorArea}<button class="primary">Print or save PDF</button></form>`);
    submitForm($('form',modal),fields=>{
      const key=fields.get('metric'),template=fields.get('preset');
      const health=Object.keys(body).concat(Object.keys(unitMap()).filter(k=>k.startsWith('bio_')));
      function unitMap(){return Object.assign({},...days.map(d=>d.more));}
      const keys=[...new Set([key,...(template==='Measurements'?[]:['kcal','protein','carbs','fat','fiber','score_Vitamins','score_Minerals','score_Electrolytes']),...(template==='Nutrition'?[]:health)])];
      const table=(head,rows)=>`<table><thead><tr>${head.map(c=>`<th>${c}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
      const rows=keys.map(k=>{
        const s=stats(days,k,only);
        return !s.count&&k!==key?'':`<tr><td>${esc(unit(k).name)}</td><td>${esc(value(s.mean,k))}</td><td>${s.count}/${s.eligible}</td><td>${s.goals?fmt(s.percent,1)+'% · '+s.goals:'—'}</td></tr>`;
      }).join('');
      const points=days.map((d,i)=>[i,usable(d,key,only),d.day]);
      const stage=document.createElement('section');stage.id='print-stage';
      stage.innerHTML=`<h1>DoDiet · ${esc(template)}</h1><p>${periodLabel} · ${source} · ${days.filter(d=>d.details.complete).length}/${days.length} complete · ${only?'complete days only':'all dates'}</p>
        ${table(['Metric','Mean','Days','Goal % · days'],rows)}
        <p>Partial and missing totals excluded. Comparisons use each date’s effective targets. Scores reflect available goals. These summaries are descriptive.</p>
        ${fields.has('chart')?scatter(points.filter(p=>p[1]!=null).map(([i,n,d])=>[i,n/unit(key).scale,d]),'Date · MM-DD',unit(key).name+' · '+unit(key).unit,false):''}
        ${fields.has('history')?table(['Day','Status',esc(unit(key).name),'Target'],days.filter(d=>!only||d.details.complete).map(d=>`<tr><td>${d.day}</td><td>${d.details.complete?'Complete':'Open'}</td><td>${esc(value(usable(d,key,only),key))}</td><td>${esc(value(targetFor(d,key),key))}</td></tr>`).join('')):''}`;
      $('#print-stage')?.remove();document.body.append(stage);
      modal.close();window.addEventListener('afterprint',()=>stage.remove(),{once:true});
      if(navigator.userAgent.includes('DoDietAndroid/1'))location.assign('/android-print');
      else window.print();
    });
  }
  return {analyse,annotation,print};
}
