import {isIPv4, isIP, BlockList} from 'node:net';
import {Resolver} from 'node:dns/promises';
import {request} from 'node:https';
import {Problem} from './db.js';

// Only connect to a checked, pinned public IPv4 address over verified TLS.
// No system proxy, cookies, address fallback, reusable sockets or delegated redirects.
const blocked=new BlockList();
for(const [ip,bits] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],
  ['192.31.196.0',24],['192.52.193.0',24],['192.88.99.0',24],['192.168.0.0',16],
  ['192.175.48.0',24],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],
  ['224.0.0.0',4],['240.0.0.0',4],['168.63.129.16',32]
]) blocked.addSubnet(ip,bits);
const rejectURL=()=>new Problem(400,'Use a public HTTPS recipe page or paste its ingredients.');
const unavailable=()=>new Problem(422,'Could not read a recipe from this page. Paste the ingredients instead.');
const limit=1024*1024;
function target(value,base) {
  if(typeof value!=='string'||!value||value.length>2048||/[\s\\\x00-\x1f]/.test(value)) throw rejectURL();
  let url;
  try {url=new URL(value,base);} catch {throw rejectURL();}
  const host=url.hostname;
  if(url.protocol!=='https:'||url.port||url.username||url.password||isIP(host)||host.length>253||
      !/^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(host)||
      /\.(?:local|internal|localhost|test|invalid|example|home|lan|arpa|onion)$/.test(host)) throw rejectURL();
  return url;
}
export function pinned(address) {
  return (_hostname,options,done)=>options.all?done(null,[{address,family:4}]):done(null,address,4);
}
function read(url,address,signal) {
  return new Promise((resolve,reject)=>{
    const req=request(url,{agent:false,signal,family:4,lookup:pinned(address),
      servername:url.hostname,rejectUnauthorized:true,maxHeaderSize:16384,
      headers:{Accept:'text/html,application/ld+json','Accept-Encoding':'identity','User-Agent':'DoDiet/0.6 recipe reader'}},
    res=>{
      res.on('error',reject);
      if(res.socket.remoteAddress!==address) return req.destroy(rejectURL());
      const h=res.headers;
      if([301,302,303,307,308].includes(res.statusCode)&&h.location) {
        resolve({location:h.location});res.destroy();return;
      }
      if(res.statusCode!==200||!/^((text\/html)|(application\/ld\+json))\s*(;|$)/i.test(h['content-type']||'')||
          (h['content-encoding']&&h['content-encoding']!=='identity')||Number(h['content-length'])>limit)
        return req.destroy(unavailable());
      const chunks=[];
      let size=0;
      res.on('data',chunk=>{
        size+=chunk.length;
        if(size>limit) req.destroy(unavailable());
        else chunks.push(chunk);
      });
      res.on('end',()=>res.complete&&size<=limit?resolve({body:Buffer.concat(chunks).toString('utf8')}):reject(unavailable()));
    });
    req.on('error',reject);
    req.end();
  });
}
export async function readRecipe(raw,{resolve,transport=read,timeout=8500}={}) {
  const resolver=new Resolver({timeout:2200,tries:1});
  const controller=new AbortController();
  let timer;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();resolver.cancel();reject(unavailable());},timeout);});
  const wait=task=>Promise.race([task,deadline]);
  try {
    let url=target(raw);
    for(let i=0;i<3;i++) {
      const ips=await wait(resolve?resolve(url.hostname):resolver.resolve4(url.hostname+'.'));
      if(!ips.length||ips.some(ip=>!isIPv4(ip)||blocked.check(ip))) throw rejectURL();
      const page=await wait(transport(url,ips[0],controller.signal));
      if(page.location){url=target(page.location,url);continue;}
      if(Buffer.byteLength(page.body)>limit) throw unavailable();
      return structured(page.body);
    }
    throw unavailable();
  } catch(err) {throw err instanceof Problem?err:unavailable();}
  finally {clearTimeout(timer);}
}

const plain=v=>typeof v==='string'?v.replace(/[\x00-\x1f]/g,' ').trim():'';
export function structured(html) {
  const blocks=[];
  if(/^\s*[\[{]/.test(html)) blocks.push(html);
  else {
    // Scan linearly, only inspect inert JSON-LD text. Never evaluate page code.
    const scripts=/<script\b[^>]{0,2048}>/ig,end=/<\/script\s*>/ig;
    let match;
    while((match=scripts.exec(html))&&blocks.length<32) {
      end.lastIndex=scripts.lastIndex;
      const close=end.exec(html);
      if(!close) break;
      if(/\stype\s*=\s*["']?application\/ld\+json(?=["';\s>])/i.test(match[0]))
        blocks.push(html.slice(scripts.lastIndex,close.index));
      scripts.lastIndex=end.lastIndex;
    }
  }
  for(const block of blocks) {
    let value;
    try {value=JSON.parse(block);} catch {continue;}
    const queue=[value];
    for(let i=0;i<queue.length && i<2000;i++) {
      const node=queue[i];
      if(!node||typeof node!=='object') continue;
      if(Array.isArray(node)) {queue.push(...node.slice(0,Math.max(0,2000-queue.length)));continue;}
      if(node['@graph']) queue.push(node['@graph']);
      if(node.mainEntity) queue.push(node.mainEntity);
      if(![node['@type']].flat().some(t=>typeof t==='string'&&/^(?:https?:\/\/schema.org\/)?Recipe$/i.test(t))) continue;
      const lines=node.recipeIngredient;
      if(!Array.isArray(lines)||!lines.length||lines.length>100) continue;
      const ingredients=lines.map(plain);
      if(ingredients.some(s=>!s||s.length>240)) continue;
      const hint=[node.recipeYield].flat().filter(x=>['string','number'].includes(typeof x)).join(' ').slice(0,80);
      return {name:plain(node.name).slice(0,100),hint,ingredients};
    }
  }
  throw unavailable();
}
