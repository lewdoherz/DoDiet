import {randomUUID, randomBytes, createHash, timingSafeEqual} from 'node:crypto';
import {derive, verify, owner, Problem} from './db.js';
import {transaction} from './plans.js';

const secret=()=>randomBytes(24).toString('base64url');
const hash=s=>createHash('sha256').update(s).digest();
const login=s=>typeof s==='string'?s.trim().toLowerCase():'';
const denied=()=>new Problem(401,'Check your username, password or one-time code.');
const conflict=()=>new Problem(409,'Account changed. Refresh and try again.');
function passwordCheck(password) {
  if(typeof password!=='string'||password.trim().length<12||password.length>256)
    throw new Problem(400,'Use a password of 12 to 256 characters.');
}
export const account=(db,id)=>db.prepare('SELECT id,login,disabled,revision FROM accounts WHERE id=?').get(id);
export const publicAccount=row=>({username:row.login,admin:row.id===1});
const credentials=(db,row)=>row?.id===1?owner(db):row;

export async function authenticate(db,mode,{username,password,code}) {
  const name=username===undefined && mode==='login'?'owner':login(username);
  const row=db.prepare('SELECT * FROM accounts WHERE login=?').get(name);
  const key=credentials(db,row);
  if(mode==='login') {
    // Equal work for missing, pending, disabled and active usernames.
    const ok=await verify(key?.digest?key:owner(db),password);
    if(!ok||!key?.digest||row.disabled||account(db,row.id)?.revision!==row.revision) throw denied();
    return {row};
  }
  const activate=mode==='activate';
  const saved=activate?row?.invite:row?.recovery;
  if(!saved||row.disabled||typeof code!=='string'||!timingSafeEqual(saved,hash(code.trim()))||
      (activate && row.expires<=Date.now())) throw denied();
  passwordCheck(password);
  return rotate(db,row,password,activate);
}

async function rotate(db,row,password,activate=false,active=()=>true) {
  const recovery=secret(),salt=randomBytes(16),digest=await derive(password,salt);
  return transaction(db,()=>{
    if(!active()||(activate && row.expires<=Date.now())) throw denied();
    const result=db.prepare(`UPDATE accounts SET salt=?,digest=?,recovery=?,invite=NULL,expires=NULL,revision=revision+1
      WHERE id=? AND disabled=0 AND revision=?`).run(row.id===1?null:salt,row.id===1?null:digest,hash(recovery),row.id,row.revision);
    if(!result.changes) throw conflict();
    if(row.id===1) db.prepare('UPDATE owner SET salt=?,digest=? WHERE id=1').run(salt,digest);
    if(activate) {
      db.prepare("INSERT INTO targets VALUES(?,1,2000,100,250,67,'{}',NULL)").run(row.id);
      db.prepare("INSERT INTO dashboard VALUES(?,1,'{}',0)").run(row.id);
      db.prepare("INSERT INTO profile VALUES(?,1,'null',0)").run(row.id);
    }
    return {row:account(db,row.id),recovery};
  });
}

export async function changePassword(db,id,{current,password},active) {
  passwordCheck(password);
  const row=db.prepare('SELECT * FROM accounts WHERE id=?').get(id);
  if(!await verify(credentials(db,row),current)) throw new Problem(400,'Check your current password.');
  return rotate(db,row,password,false,active);
}

export function family(db,id,method,data) {
  if(id!==1) throw new Problem(403,'Only the owner can manage invitations.');
  if(method==='GET') return db.prepare(`SELECT login AS username,revision,
    CASE WHEN disabled THEN 'Paused' WHEN invite IS NULL THEN 'Active'
      WHEN expires<=? THEN 'Expired' ELSE 'Invited' END AS status FROM accounts WHERE id<>1 ORDER BY login`).all(Date.now());
  if(method!=='POST') throw new Problem(405,'Invalid operation.');
  const name=login(data.username);
  if(!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(name)||name==='owner')
    throw new Problem(400,'Use 3–32 letters (a–z), numbers, periods, underscores or hyphens. Start with a letter or number.');
  const row=db.prepare('SELECT id,invite,revision,disabled FROM accounts WHERE login=?').get(name);
  if((row?.revision??0)!==data.revision) throw conflict();
  if(data.action==='invite' && (!row||row.invite)) {
    const code=secret(),expires=Date.now()+86400000;
    if(row) db.prepare('UPDATE accounts SET invite=?,expires=?,revision=revision+1 WHERE id=?').run(hash(code),expires,row.id);
    else {
      if(db.prepare('SELECT count(*) n FROM accounts').get().n>=50) throw new Problem(400,'Household limit reached.');
      db.prepare('INSERT INTO accounts(uid,login,invite,expires) VALUES(?,?,?,?)').run(randomUUID(),name,hash(code),expires);
    }
    return {username:name,code};
  }
  if(row?.invite && data.action==='cancel') {
    db.prepare('DELETE FROM accounts WHERE id=? AND invite IS NOT NULL').run(row.id);
    return {cancelled:true};
  }
  if(row && !row.invite && data.action===(row.disabled?'resume':'pause')) {
    db.prepare('UPDATE accounts SET disabled=1-disabled,revision=revision+1 WHERE id=?').run(row.id);
    return {updated:true};
  }
  throw conflict();
}
