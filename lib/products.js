import { micro, barcode } from '../public/shared.js';
import { Problem } from './db.js';
import { savedProduct } from './catalog.js';

const fields = 'code,product_name,product_name_en,brands,nutriments,serving_size,serving_quantity,serving_quantity_unit,product_quantity_unit,quantity';
const unavailable = () => new Problem(503,'Open Food Facts is unavailable. Try again later or enter the label.');
const limited = () => new Problem(429,'Too many lookups. Wait a minute or enter the label.');
const text = s => typeof s === 'string' ? s.replace(/[\u0000-\u001f]/g,' ').trim() : '';
function numeric(v) {
  if (typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v)) v=Number(v);
  if (Number.isFinite(v) && v>=0) return v;
}
function amount(n,k) {
  // Do not turn a less-than / trace declaration into an exact quantity.
  if (n[k+'_modifier'] && n[k+'_modifier'] !== '=') return;
  return numeric(n[k+'_100g']);
}
function basis(p) {
  const serving = text(p.serving_size);
  const unit = text(p.serving_quantity_unit).toLowerCase();
  const volume = unit==='ml' || (!unit && /\d\s*(ml|cl|l)\b/i.test(serving)) ||
    (!serving && (p.product_quantity_unit==='ml' || /\d\s*(ml|cl|l)\b/i.test(text(p.quantity))));
  const measure=volume?'ml':'g';
  const size=numeric(p.serving_quantity);
  const base=size>=0.1 && size<=10000 && (unit===measure ||
    (!unit && /\d\s*(?:g|ml)\b/i.test(serving))) ? size : 100;
  return {measure,base};
}

export function fromLabel(p,code) {
  if (!p || typeof p !== 'object' || !barcode(p.code) || p.code.padStart(14,'0')!==code.padStart(14,'0'))
    throw unavailable();
  const description=text(p.product_name)||text(p.product_name_en);
  const brand=text(p.brands).split(',')[0].trim();
  const name=[description,brand && !description.toLowerCase().includes(brand.toLowerCase()) ? brand : ''].filter(Boolean).join(' · ').slice(0,100);
  const {measure,base}=basis(p);
  const result={name,base,measure,barcode:code,source:p.code,micros:{}};
  const n=p.nutriments || {};
  const scale=(v,multiplier=1)=>Number((v*multiplier*base/100).toPrecision(11));
  const kcal = amount(n,'energy-kcal') ?? ((amount(n,'energy-kj') ?? amount(n,'energy')) / 4.184);
  const macros={kcal,protein:amount(n,'proteins'),carbs:amount(n,'carbohydrates'),fat:amount(n,'fat')};
  for (const [key,value] of Object.entries(macros))
    if (Number.isFinite(value) && scale(value)<=100000) result[key]=scale(value);
  // OFF normalizes all mass-based _100g fields to grams, including micronutrients.
  // The contributor's _unit describes the label, not these normalized values.
  for (const [key,[,unit,,off]] of Object.entries(micro)) {
    if (!off) continue;
    const value=amount(n,off);
    if (value===undefined || value>100) continue;
    const converted=scale(value,unit==='g'?1:unit==='mg'?1000:1000000);
    if (converted<=100000000) result.micros[key]=converted;
  }
  return result;
}

async function readProduct(fetcher,code) {
  const url='https://world.openfoodfacts.org/api/v2/product/'+code+'?fields='+fields;
  try {
    const res=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{Accept:'application/json','User-Agent':'DoDiet/0.6.0 (+https://github.com/lewdoherz/DoDiet/issues)'}});
    if(res.status===429) throw limited();
    if(!res.ok && res.status!==404) throw unavailable();
    const payload=await res.json();
    if(payload?.status===0) return null;
    if(!res.ok || payload?.status!==1) throw unavailable();
    return fromLabel(payload.product,code);
  } catch(e) { throw e instanceof Problem ? e : unavailable(); }
}

export function productLookup(db,fetcher=fetch) {
  const cache=new Map(), pending=new Map();
  let times=[];
  return async ({code:raw,external},actor=db)=>{
    const code=barcode(raw);
    if (!code) throw new Problem(400,'Enter a valid UPC or EAN, including its check digit.');
    const key=(actor.id??1)+':'+code.padStart(14,'0');
    const saved=savedProduct(actor,code);
    if (saved) return {kind:'saved',food:saved};
    if (external!==true) return {kind:'local-miss'};
    const now=Date.now();
    if(cache.get(key)?.until>now) return cache.get(key).value;
    if(!pending.has(key)) {
      times=times.filter(t=>now-t<60000);
      if(times.length>=12) throw limited();
      times.push(now);
      const request=readProduct(fetcher,code).then(food=>{
        const value=food ? {kind:'label',food} : {kind:'unknown'};
        if(cache.size>=128) cache.delete(cache.keys().next().value);
        cache.set(key,{value,until:Date.now()+(food?3600000:300000)});
        return value;
      }).finally(()=>pending.delete(key));
      pending.set(key,request);
    }
    const response=await pending.get(key);
    const added=savedProduct(actor,code);
    return added ? {kind:'saved',food:added} : response;
  };
}
