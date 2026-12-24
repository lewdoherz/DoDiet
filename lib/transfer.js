import {Problem} from './db.js';
import {transaction} from './plans.js';
import {preferences,validMeal} from './preferences.js';
import {lookup,search} from './catalog.js';
import {check,current,config,observation,hash} from './well.js';
import {clockOK,allTypes} from '../public/well.js';
import {micro,validDay,portion} from '../public/shared.js';

const identity=db=>db.prepare('SELECT uid FROM accounts WHERE id=:account').get().uid;
const receipt=(db,token)=>db.prepare('SELECT digest,result FROM receipts WHERE account=:account AND token=?').get(token);
function record(db,token,digest,result) {
  db.prepare('INSERT INTO receipts VALUES(:account,?,?,?)').run(token,digest,JSON.stringify(result));
}
function resolved(db,item) {
  check(item && typeof item.foodId==='string');
  const food=lookup(db,item.foodId);
  current(food&&food.revision===item.foodRevision);
  check(Number.isInteger(item.unit)&&item.unit>=0&&item.unit<food.units.length&&
    Number.isFinite(item.amount)&&item.amount>=.001&&item.amount<=100000&&portion(food,item.amount,item.unit).grams<=100000);
  return food;
}
function insert(db,{day,time,meal,amount,unit},food) {
  check(validDay(day)&&validMeal(db,meal)&&(time==null||clockOK(time)));
  const id=db.prepare('INSERT INTO entries(account,day,meal,amount,unit,foodId,snapshot) VALUES(:account,?,?,?,?,?,?)')
    .run(day,meal,amount,unit,food.id,JSON.stringify(food)).lastInsertRowid;
  if(time)db.prepare('INSERT INTO entry_times VALUES(?,? ,:account)').run(id,time);
  return {id};
}
function sync(db,{uid,token,item}) {
  if(uid!==identity(db))throw new Problem(403,'Sign in to the linked account.');
  check(typeof token==='string'&&/^[a-f0-9-]{36}$/.test(token)&&item);
  const key='offline-'+token,digest=hash(JSON.stringify(item));
  return transaction(db,()=>{
    const prior=receipt(db,key);
    if(prior){current(prior.digest===digest);return {...JSON.parse(prior.result),replayed:true};}
    const result=insert(db,item,resolved(db,item));
    record(db,key,digest,result);
    return result;
  });
}

// Quoted fields, escaped quotes, CRLF and embedded line breaks. Never evaluate cells.
export function parseCSV(text) {
  check(typeof text==='string'&&text.length<=1500000&&!text.includes('\0'),'Choose a UTF-8 CSV of up to 1.5 million characters.');
  text=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const rows=[];let row=[],cell='',quoted=false,done=false;
  for(let i=0;i<=text.length;i++) {
    const c=text[i]??'\n';
    if(quoted) {
      if(c!=='"')cell+=c;
      else if(text[i+1]==='"'){cell+='"';i++;}
      else{quoted=false;done=true;}
    } else if(c===','||c==='\n') {
      check(row.length<180&&cell.length<=500,'CSV field or column limit exceeded.');
      row.push(cell.trim());cell='';done=false;
      if(c==='\n') {
        if(row.some(Boolean))rows.push(row);
        row=[];check(rows.length<=1001,'Split larger exports into files of 1,000 rows with a header.');
      }
    } else if(!done&&!cell&&c==='"')quoted=true;
    else {check(!done&&c!=='"','Unexpected quote in CSV.');cell+=c;}
  }
  check(!quoted&&rows.length>=2,'Check CSV quotes and rows.');
  return rows;
}
const norm=v=>v.toLowerCase().replaceAll('μ','µ').replace(/\s+/g,' ').trim();
function numeric(v) {
  check(typeof v==='string'&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v)&&Number.isFinite(Number(v)),'Missing or invalid number.');
  return Number(v);
}
function dateValue(s,fmt) {
  const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if(m&&['mdy','dmy'].includes(fmt)){
    const [,a,b,y]=m;
    s=[y,...(fmt==='mdy'?[a,b]:[b,a]).map(v=>v.padStart(2,'0'))].join('-');
  }
  check(validDay(s),'Invalid date or slash-date order.');return s;
}
function timeValue(s) {
  if(!s)return null;
  const m=/^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?\s*(am|pm)?$/i.exec(s);
  check(m&&Number(m[1])<24&&(!m[3]||(+m[1]>=1&&+m[1]<=12)),'Invalid time.');
  const h=m[3]?+m[1]%12+(/pm/i.test(m[3])?12:0):+m[1];
  return String(h).padStart(2,'0')+':'+m[2];
}
const names={sugars:'sugar','vitamin a (rae)':'a','omega-3':'omega3','omega-6':'omega6','net carbs':'net','vitamin b12':'b12','vitamin b6':'b6','b1 (thiamine)':'b1',
  'b2 (riboflavin)':'b2','b5 (pantothenic acid)':'b5','b6 (pyridoxine)':'b6','b12 (cobalamin)':'b12',
  fiber:'fiber',fibre:'fiber',saturated:'saturated',monounsaturated:'mono',polyunsaturated:'poly',trans:'trans'};
const units={mg:1000,g:1e6,'µg':1,mcg:1,ug:1};
function snapshot(row,name,token) {
  const food={name,id:'csv-'+token.slice(-24),measure:'portion',base:1,units:[[row.amount||'exported portion',1]],micros:{},imported:true,supplement:/^supplements?$/i.test(row.category??'')};
  for(const [k,cols] of Object.entries({protein:['protein (g)'],carbs:['carbs (g)','carbohydrates (g)','total carbs (g)'],fat:['fat (g)'],kcal:['energy (kcal)','calories (kcal)','energy (kj)']})){
    const col=cols.find(c=>row[c]!=null);
    const v=numeric(row[col])/(col==='energy (kj)'?4.184:1);
    check(v>=0&&v<=100000);food[k]=v;
  }
  for(const [title,raw] of Object.entries(row)){
    const match=/^(.*?) \((mg|g|µg|mcg|ug)\)$/.exec(title);
    if(!match||raw==='')continue;
    const [,field,unit]=match;
    const k=Object.hasOwn(names,field)?names[field]:Object.keys(micro).find(k=>norm(micro[k][0])===field);
    if(!k)continue;
    const n=numeric(raw)*units[unit]/units[micro[k][1]];
    check(n>=0&&n<=1e8);food.micros[k]=n;
  }
  return food;
}
const bioNames={'weight':'scaleWeight','body weight':'scaleWeight','body fat':'fatReading','body fat %':'fatReading',
  'resting heart rate':'pulse','heart rate variability':'hrv','blood glucose':'glucose'};
function convert(row,settings,day,time) {
  const label=norm(row.metric),unit=norm(row.unit??'');
  const def=allTypes(settings).find(d=>d.id===bioNames[label]||norm(d.name)===label);
  check(def && !['sleep','pressure'].includes(def.type),'Unrecognized metric. Add a matching custom field first.');
  let value=numeric(row.amount??row.value);
  if(def.unit==='kg'&&['lb','lbs'].includes(unit))value*=.45359237;
  else if(def.unit==='cm'&&['in','inches'].includes(unit))value*=2.54;
  else if(def.unit==='°C'&&['°f','f'].includes(unit))value=(value-32)*5/9;
  else check(norm(def.unit)===unit,'Unsupported unit. Match the metric’s configured unit.');
  check(Math.abs(value)<=1e9&&(!(def.type==='rating')||(Number.isInteger(value)&&value>=1&&value<=5))&&
    (def.type!=='count'||Number.isInteger(value)&&value>=0)&&(def.type!=='toggle'||[0,1].includes(value))&&
    (def.category==='My metrics'||def.id==='temperature'||value>=0)&&(def.id!=='fatReading'||value<=100),'Invalid metric amount.');
  return {day,time:time??'12:00',metric:def.id,value};
}
function csv(db,{text,format,groups={},links={},selected,ticket}) {
  check(groups&&typeof groups==='object'&&links&&typeof links==='object');
  const [head,...lines]=parseCSV(text),columns=head.map(norm);
  check(columns.includes('day')||columns.includes('date'),'Expected a Day or Date column.');
  const bio=columns.includes('metric'),hasFood=columns.includes('food name');
  check(new Set(columns).size===columns.length&&(bio||hasFood),'Use a servings or biometrics CSV with distinct column names.');
  const settings=config(db),meals=preferences(db).groups;
  const sourceGroups=new Set(),seen=new Map(),prepared=[],unlinked=new Set();
  for(const [i,line] of lines.entries()) {
    const row=Object.fromEntries(columns.map((col,n)=>[col,line[n]]));
    const group=row.group||'Ungrouped',name=bio?row.metric:row['food name'];
    const info={i,group,name,amount:row.amount||''};
    if(!bio)sourceGroups.add(group);
    try {
      check(columns.length===line.length&&name&&name.length<=100&&!/[\x00-\x1f]/.test(name),'Check name or columns.');
      const day=dateValue(row.day??row.date,format),time=timeValue(row.time);
      Object.assign(info,{day,time});
      const signature=JSON.stringify([day,time,norm(group),norm(name),row.amount??row.value,row.unit??'',bio]);
      if(!bio&&row.amount)check(!/[\x00-\x1f]/.test(row.amount)&&row.amount.length<=100);
      const ordinal=seen.get(signature)??0;seen.set(signature,ordinal+1);
      const token='csv-'+hash(JSON.stringify([signature,ordinal]));
      let entry,food;
      if(bio){
        entry=convert(row,settings,day,time);
        info.detail=entry.value.toFixed(3).replace(/\.?0+$/,'')+' '+allTypes(settings).find(d=>d.id===entry.metric).unit;
      }else{
        const meal=Object.hasOwn(groups,group)?groups[group]:meals.find(g=>[norm(g.name),norm(g.id)].includes(norm(group)))?.id;
        info.meal=meal;
        if(Object.hasOwn(links,i)) {
          check(links[i]&&typeof links[i]==='object');
          entry={day,time,meal,amount:links[i].amount,unit:links[i].unit};food=resolved(db,links[i]);
        }else {
          if(!columns.some(c=>['energy (kcal)','calories (kcal)','energy (kj)'].includes(c))) {
            unlinked.add(i);throw new Problem(400,'Match a food and verify the portion.');
          }
          entry={day,time,meal,amount:1,unit:0};food=snapshot(row,name,token);
        }
        info.detail=(food.imported?'':food.name+' · ')+Number(portion(food,entry.amount,entry.unit).kcal.toFixed(2))+' kcal';
        check(meals.some(g=>g.id===meal),'Map this meal group.');
      }
      const prior=receipt(db,token);
      if(prior)info.error='Already imported';
      prepared.push({info,token,food,entry});
    }catch(e){
      if(!(e instanceof Problem))throw e;
      prepared.push({info:{...info,error:e.message}});
    }
  }
  const proof=hash(JSON.stringify([identity(db),text,format,groups,links,prepared.map(r=>r.info)]));
  if(!ticket)return {ticket:proof,rows:prepared.map(r=>r.info),groups:[...sourceGroups],unlinked:[...unlinked],bio};
  current(proof===ticket);
  check(Array.isArray(selected)&&selected.length&&selected.length<=1000&&new Set(selected).size===selected.length);
  return transaction(db,()=>{
    let size=0;
    for(const i of selected){
      check(Number.isInteger(i)&&prepared[i]&&!prepared[i].info.error);
      const {token,entry,food}=prepared[i];
      size+=JSON.stringify(food??entry).length;
      check(size<=4*1024*1024,'Select fewer entries for one batch.');
      const result=bio?observation(db,{...entry,imported:true},null,settings):insert(db,entry,food);
      record(db,token,proof,{...result,type:bio?'reading':'meal'});
    }
    return {count:selected.length};
  });
}
export function transfer(db,method,path,data) {
  if(method==='GET'&&path==='/api/locker') {
    const list=['favorites','recent','recipes','custom','all'].flatMap(filter=>search(db,new URLSearchParams({filter})));
    return {uid:identity(db),groups:preferences(db).groups,foods:[...new Map(list.map(f=>[f.id,f])).values()].slice(0,300)
      .map(({id,name,localName,units,kcal,base,revision,recipe,measure})=>({id,name,localName,units,kcal,base,revision,recipe,measure}))};
  }
  if(method==='POST'&&path==='/api/sync')return sync(db,data);
  if(method==='POST'&&path==='/api/csv')return csv(db,data);
  throw new Problem(405,'Invalid operation.');
}
