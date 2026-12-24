// Only a public, account-free offline entry screen. Never intercept API requests.
const name='dodiet-offline-10';
const assets=['/offline.html','/offline.js','/style.css','/v9.css','/dm-sans.woff2','/mark.svg'];
self.addEventListener('install',e=>e.waitUntil((async()=>{
  await (await caches.open(name)).addAll(assets.map(p=>new Request(p,{cache:'reload',credentials:'omit'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil(Promise.all([self.clients.claim(),caches.delete('dodiet-offline-09')])));
self.addEventListener('fetch',e=>{
  const r=e.request,url=new URL(r.url);
  if(r.method!=='GET'||url.origin!==location.origin||url.search)return;
  const home=url.pathname==='/'&&r.mode==='navigate';
  if(!home&&!assets.includes(url.pathname))return;
  e.respondWith(fetch(r).catch(async()=>{
    const page=(await caches.open(name));
    return await page.match(home?'/offline.html':url.pathname)??Response.error();
  }));
});
