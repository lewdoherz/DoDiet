import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server.js';
import {openDatabase,setPassword} from '../lib/db.js';

test('production PWA follows the configured TLS origin with loopback-only transport',async t=>{
  const origin=process.env.DODIET_TEST_ORIGIN||'https://diary.example.com';
  const db=openDatabase(':memory:');
  await setPassword(db,randomUUID());
  const server=createApp(db,{origin,production:true}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();db.close();});
  const read=(path,host=new URL(origin).host)=>new Promise((resolve,reject)=>{
    // The configured hostname is only a Host header. Never resolve it or follow redirects.
    request({hostname:'127.0.0.1',port:server.address().port,path,headers:{host,'x-forwarded-proto':'https'}},res=>{
      const chunks=[];
      res.on('data',b=>chunks.push(b));
      res.on('end',()=>resolve({code:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
    }).on('error',reject).end();
  });
  assert.equal((await read('/','wrong.example.com')).code,403);
  assert.deepEqual(JSON.parse((await read('/api/session')).body),{signedIn:false,setup:false});
  for(const p of ['foods','family','export','planned','profile','diary']) assert.equal((await read('/api/'+p)).code,401);
  const manifest=JSON.parse((await read('/manifest.webmanifest')).body);
  for(const field of ['id','start_url','scope']) assert.equal(new URL(manifest[field],origin).href,origin+'/');
  assert.equal(manifest.display,'standalone');
  for(const {src,sizes} of manifest.icons) {
    assert.equal(new URL(src,origin).origin,origin);
    const {body}=await read(src);
    assert.equal(body.readUInt32BE(16)+'x'+body.readUInt32BE(20),sizes);
  }
  for(const f of ['/','/app.js','/household.js','/calendar.js','/family.css','/goals.js','/recipe-import.js','/sw.js']) {
    const {headers,body,code}=await read(f);
    assert.equal(code,200);assert.equal(headers['cache-control'],'no-store');
    if(f==='/sw.js') assert.doesNotMatch(body.toString(),/caches\.|cache\.put/);
    if(f==='/') assert.match(body.toString(),/href="\/manifest.webmanifest"/);
  }
});
