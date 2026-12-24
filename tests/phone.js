// Synthetic device. Only use this with the isolated in-memory and migration fixtures.
import {randomBytes} from 'node:crypto';
import {scope} from '../lib/db.js';
import {mobile} from '../lib/mobile.js';
import {defaults,measureAPI} from '../lib/sensors.js';
export const today=new Date().toISOString().slice(0,10);
export function record(value,day=today,fields={}){
  const end=Date.parse(day)+12*3600000;
  return {id:'reading-1',origin:'org.example.watch',value,start:end,end,offset:0,...fields};
}
export function pairFixture(db,settings={},account=1){
  const view=scope(db,account);
  const session=db.prepare('SELECT revision FROM accounts WHERE id=?').get(account);
  const web=(op,data={},clock)=>mobile(view,'/api/devices',{op,...data},session,clock);
  const token=randomBytes(32).toString('hex');
  const code=web('issue').code;
  const {id,challenge}=mobile(view,'/api/native',{op:'begin',code,token,name:'Sample Android'},session);
  const key={id,token};
  const send=(op,data={})=>mobile(view,'/api/native',{op,...key,...data},session);
  web('approve',{id,challenge,revision:1});
  key.revision=send('configure',{revision:2,settings:{...defaults,...settings}}).revision;
  key.generation=send('start').generation;
  const write=(kind,records,total,day=today)=>send('sync',{kind,today:day,days:[{day,records,total}]});
  return {view,key,send,web,write};
}
export function seedPhone(db,day=today){
  const {key,view,write,send}=pairFixture(db,{read:['weight','active','sleep','steps'],widgets:true});
  write('weight',[record(68.2,day)],undefined,day);
  const end=Date.parse(day)+8*3600000,start=end-8*3600000;
  write('steps',[record(3400,day,{start,end})],3400,day);
  write('active',[record(280,day,{start,end})],280,day);
  write('sleep',[record(8,day,{start,end,stages:[[start,end,4]]})],8,day);
  measureAPI(view,'PUT',null,{day,order:['body','device','manual','csv'],version:0,revision:0,bodyFat:'',weight:key.id+':reading-1'});
  send('finish');
}
