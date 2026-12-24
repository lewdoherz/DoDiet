// Simulate the container entry point using only the tracked runtime manifest and a temporary DB.
import {mkdtempSync,readFileSync,rmSync,copyFileSync,mkdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {request} from 'node:http';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const dir=mkdtempSync(join(tmpdir(),'dodiet-runtime-')),root=join(dir,'app'),data=join(dir,'diary');
const origin=process.env.DODIET_TEST_ORIGIN||'https://diary.example.com',host=new URL(origin).host;
const files=readFileSync('deploy/runtime-files.txt','utf8').trim().split(/\r?\n/);
let app;
const stop=async()=>{
 if(app && app.exitCode===null) {app.kill();await once(app,'exit');}
 app=null;
};
try {
 for(const f of files){
   if(!/^(lib|public)\/[\w\.-]+$|^server\.js$|^package\.json$/.test(f))throw Error();
   mkdirSync(dirname(join(root,f)),{recursive:true});copyFileSync(f,join(root,f));
 }
 const {openDatabase,setPassword}=await import(pathToFileURL(join(root,'lib/db.js')).href);
 const db=openDatabase(join(data,'diary.sqlite')),password=randomUUID();
 await setPassword(db,password);db.close();
 const portProbe=createServer().listen(0,'127.0.0.1');
 await once(portProbe,'listening');const port=portProbe.address().port;
 portProbe.close();await once(portProbe,'close');
 const call=(path,method,body,auth={})=>new Promise((resolve,reject)=>{
   const req=request({hostname:'127.0.0.1',port,path,method,headers:{host,origin,'x-forwarded-proto':'https','content-type':'application/json', ...auth}},res=>{
     let data='';res.on('data',c=>data+=c);res.on('end',()=>resolve({code:res.statusCode,headers:res.headers,data}));
   });req.on('error',reject);req.end(body?JSON.stringify(body):undefined);
 });
 let auth;
 for(let n=0;n<2;n++) {
   app=spawn(process.execPath,['server.js'],{cwd:root,windowsHide:true,env:{...process.env,NODE_ENV:'production',DODIET_DATA:data,DODIET_ORIGIN:origin,PORT:String(port)},stdio:['ignore','pipe','ignore']});
   await once(app.stdout,'data',{signal:AbortSignal.timeout(5000)});
   if(auth)assert.equal((await call('/api/foods','GET',null,auth)).code,401);
   const login=await call('/api/login','POST',{password});
   assert.equal(login.code,200);
   auth={cookie:login.headers['set-cookie'][0].split(';')[0],'x-dodiet-session':JSON.parse(login.data).nonce};
   if(n===0)assert.equal((await call('/api/entries','POST',{foodId:'173944',meal:'Lunch',amount:100,unit:0,day:'2025-11-01'},auth)).code,200);
   assert.equal(JSON.parse((await call('/api/diary?day=2025-11-01','GET',null,auth)).data).totals.kcal,89);
   if(n===0){
     assert.equal((await call('/api/activity','POST',{day:'2025-11-01',name:'Walk',extra:true,kcal:210,revision:0},auth)).code,200);
     assert.equal((await call('/api/fasts','POST',{revision:1,action:'start',offset:0},auth)).code,200);
   }
   assert.equal(JSON.parse((await call('/api/fasts','GET',null,auth)).data).items[0].end,null);
   assert.equal(JSON.parse((await call('/api/energy?day=2025-11-01','GET',null,auth)).data).activity[0].kcal,210);
   for(const f of files.filter(f=>f.startsWith('public/')))assert.equal((await call(f.slice(6),'GET')).code,200);
   await stop();
 }
 console.log('Clean '+files.length+'-file runtime, local production configuration, all client assets and two-process restart persistence passed.');
}finally{await stop();rmSync(dir,{recursive:true,force:true});}
