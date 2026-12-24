import {defaults,keys} from '../public/nutrition.js';
import {Problem} from './db.js';

export function preferences(db) {
  const {settings,revision}=db.prepare('SELECT settings,revision FROM dashboard WHERE account=:account').get();
  return {...defaults,...JSON.parse(settings).preferences,revision};
}
export const validMeal=(db,id)=>preferences(db).groups.some(g=>g.id===id);
export function savePreferences(db,{revision,groups,scoreKeys,highlights}) {
  const prev=preferences(db);
  const valid=(list,max)=>Array.isArray(list)&&list.length<=max&&new Set(list).size===list.length&&list.every(k=>keys.includes(k));
  if(!valid(highlights,8)||!valid(scoreKeys,keys.length)) throw new Problem(400,'Choose up to 8 highlights and use each nutrient once.');
  const ids=Array.isArray(groups)?groups.map(g=>g?.id):[];
  if(ids.length>12 || new Set(ids).size!==ids.length || !prev.groups.every(g=>ids.includes(g.id)) ||
    !groups.every(g=>typeof g?.id==='string' && (defaults.groups.some(m=>m.id===g.id)||/^group[1-8]$/.test(g.id)) &&
      typeof g.name==='string' && g.name.trim() && g.name.length<=30 && !/[\x00-\x1f<>]/.test(g.name)) ||
    new Set(groups.map(g=>g.name.trim().toLowerCase())).size!==ids.length)
    throw new Problem(400,'Keep existing groups. Choose distinct names of 1–30 characters.');
  const settings={highlights,scoreKeys,groups:groups.map(({id,name})=>({id,name:name.trim()}))};
  if(revision!==prev.revision || !db.prepare("UPDATE dashboard SET settings=json_set(settings,'$.preferences',json(?)),revision=revision+1 WHERE account=:account AND revision=?")
    .run(JSON.stringify(settings),revision).changes) throw new Problem(409,'Preferences changed. Refresh and try again.');
  return preferences(db);
}
