// Ephemeral, local Android test only. Generate a different test secret for each run.
import {randomBytes} from 'node:crypto';
import {openDatabase,setPassword} from '../lib/db.js';
import {diary} from '../lib/diary.js';
import {createApp} from '../server.js';
import {once} from 'node:events';
const db=openDatabase(':memory:');
const password=randomBytes(24).toString('hex');
await setPassword(db,password);
const day=new Date().toISOString().slice(0,10);
const post=(path,data,method='POST')=>diary(db,method,new URL('/api/'+path,'http://local'),data);
post('entries',{day,meal:'Breakfast',foodId:'173944',amount:120,unit:0,time:'09:00'});
post('journal',{day,revision:0,details:{water:650,weight:68.2,complete:false}},'PUT');
const server=createApp(db,{products:async()=>({found:false})});
server.prependListener('request',(req,res)=>{
  if(req.url==='/test-secret' && req.method==='GET'){
    res.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store'});
    res.end(password);
  }
});
// Keep test routes outside of the production handler.
const [test,app]=server.listeners('request');
server.removeAllListeners('request');
server.on('request',(req,res)=>req.url==='/test-secret'?test(req,res):app(req,res));
server.listen(43981,'127.0.0.1');
await once(server,'listening');
console.log('In-memory emulator fixture ready. Close with Ctrl+C.');
setTimeout(()=>server.close(),3600000).unref();
