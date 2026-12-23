// The snapshot, upload, and recovery steps run as different OS users.
// No credentials, rclone output, or diary contents are written to the log.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync,
  renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const snapshot = fileURLToPath(new URL('./snapshot.js', import.meta.url));
const nonce = () => randomBytes(8).toString('hex');
const dayMS = 86400000;
const period = t => new Date(t + 8 * 3600000).toISOString().slice(0,10); // Asia/Shanghai
const digest = (p, alg='sha256') => createHash(alg).update(readFileSync(p)).digest('hex');
const read = p => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/,''));
function requireOK(ok, stage) {
  if (!ok) throw new Error(stage);
}
function save(p, data, mode=0o600) {
  const temp = p + '.' + nonce();
  writeFileSync(temp, JSON.stringify(data) + '\n', {flag:'wx',mode,flush:true});
  chmodSync(temp,mode);
  renameSync(temp,p);
}
function run(stage, exe, args, env=process.env) {
  const r = spawnSync(exe, args, {env, windowsHide:true, encoding:'utf8',
    timeout:600000, maxBuffer:4*1024*1024, stdio:['ignore','pipe','pipe']});
  requireOK(r.status === 0, stage);
  return r.stdout;
}
function temporary(parent, fn) {
  const dir = mkdtempSync(join(parent,'.dodiet-'));
  try { return fn(dir); }
  finally { rmSync(dir,{recursive:true,force:true}); }
}

// UTC in names makes sorting unambiguous. Group by Shanghai calendar periods.
export function archiveName(job, t, suffix=nonce()) {
  requireOK(/^[a-f0-9]{16}$/.test(job) && /^[a-f0-9]{16}$/.test(suffix),'job');
  return 'dodiet-' + job + '-' + new Date(t).toISOString().replaceAll(':','-') + '-' + suffix + '.age';
}
export function archiveTime(job, name) {
  const m = /^dodiet-([a-f0-9]{16})-(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d\.\d{3}Z)-([a-f0-9]{16})\.age$/.exec(name);
  if (!m || m[1] !== job) return null;
  const t = Date.parse(m[2]+':'+m[3]+':'+m[4]);
  return Number.isFinite(t) && archiveName(job,t,m[5])===name ? t : null;
}
export function retention(job, names) {
  const keep = new Set(), days = new Set(), weeks = new Set(), months = new Set();
  for (const name of [...names].sort().reverse()) {
    const t = archiveTime(job,name);
    if (t === null) continue;
    const day = period(t);
    const monday = period(t - (new Date(day).getUTCDay()+6)%7 * dayMS);
    for (const [set,key,limit] of [[days,day,7],[weeks,monday,4],[months,day.slice(0,7),12]]) {
      if (set.size < limit && !set.has(key)) { set.add(key); keep.add(name); }
    }
  }
  return keep;
}
export function seal(cfg) {
  requireOK(/^age1[a-z0-9]+$/.test(cfg.recipient),'recipient');
  temporary(cfg.spool, dir => {
    const file=join(dir,'snapshot.age'), receipt=join(dir,'receipt');
    run('snapshot',process.execPath,[snapshot,'backup',file,cfg.recipient],
      {...process.env,DODIET_SNAPSHOT_RECEIPT:receipt});
    const hash=readFileSync(receipt,'utf8');
    requireOK(/^[a-f0-9]{64}$/.test(hash),'receipt');
    const info={name:archiveName(cfg.job,Date.now()),hash,sha256:digest(file)};
    chmodSync(file,0o640);
    renameSync(file,join(cfg.spool,'snapshot.age'));
    save(join(cfg.spool,'sealed.json'),info,0o640);
  });
}
export function drive(cfg) {
  requireOK(/^[\w-]{10,200}$/.test(cfg.folderId),'folder');
  const file=readFileSync(cfg.config,'utf8');
  requireOK(/^\[dodiet\]\s*$/m.test(file) && /^scope\s*=\s*drive\.file\s*$/m.test(file),'scope');
  const call=(stage,...args)=>run(stage,cfg.rclone||'rclone',[
    '--config',cfg.config,'--drive-scope','drive.file','--drive-root-folder-id',cfg.folderId,
    '--drive-skip-shortcuts','--drive-use-trash','--retries','3','--low-level-retries','4',
    '--contimeout','20s','--timeout','2m','--log-level','ERROR',...args]);
  const remote=name=>{
    requireOK(archiveTime(cfg.job,name)!==null,'name');
    return 'dodiet:'+name;
  };
  return {
    list:()=>JSON.parse(call('list','lsjson','dodiet:','--files-only','--max-depth','1')),
    put:(p,n)=>call('upload','copyto',p,remote(n),'--immutable','--checksum'),
    get:(n,p)=>call('download','copyto',remote(n),p,'--immutable'),
    remove:n=>call('trash','deletefile',remote(n))
  };
}
function index(cfg, remote) {
  const files=new Map();
  for(const f of remote.list()) {
    if (archiveTime(cfg.job,f.Path)===null) continue;
    requireOK(!files.has(f.Path) && !f.IsDir && !!f.ID,'ambiguous');
    files.set(f.Path,f);
  }
  return files;
}
export function upload(cfg, remote=drive(cfg)) {
  const sealed=read(join(cfg.spool,'sealed.json')), name=sealed.name;
  const t=archiveTime(cfg.job,name), p=join(cfg.spool,'snapshot.age');
  requireOK(t!==null && t<=Date.now()+60000 && Date.now()-t<dayMS,'snapshot-age');
  requireOK(lstatSync(p).isFile() && digest(p)===sealed.sha256 &&
    readFileSync(p).subarray(0,21).toString()==='age-encryption.org/v1','ciphertext');
  const ledger=join(cfg.state,'ledger.json');
  const db=existsSync(ledger)?read(ledger):{job:cfg.job,folderId:cfg.folderId,files:{}};
  requireOK(db.job===cfg.job && db.folderId===cfg.folderId,'ledger');
  const before=index(cfg,remote);
  const same=before.get(name);
  if(same) requireOK(db.files[name]?.id===same.ID,'collision');
  else remote.put(p,name);
  const files=index(cfg,remote);
  const item=files.get(name);
  requireOK(item && item.Size===statSync(p).size,'size');
  const verify=(n,hash)=>temporary(cfg.state,d=>{
    const copy=join(d,'verify.age');
    remote.get(n,copy);
    requireOK(digest(copy)===hash,'checksum');
  });
  verify(name,sealed.sha256);
  db.files[name]={id:item.ID,sha256:sealed.sha256};
  save(ledger,db);
  // Only files we previously uploaded and verified can be rotated.
  const owned=Object.keys(db.files).filter(n=>files.get(n)?.ID===db.files[n].id && files.has(n));
  const keep=retention(cfg.job,owned);
  requireOK(keep.has(name),'clock');
  for(const n of owned) {
    if(keep.has(n)) continue;
    verify(n,db.files[n].sha256);
    const current=index(cfg,remote);
    requireOK(current.get(n)?.ID===db.files[n].id && current.get(name)?.ID===item.ID,'identity');
    remote.remove(n);
    delete db.files[n];
    save(ledger,db);
  }
  save(join(cfg.state,'last-success.json'),{...sealed,verified:new Date().toISOString()});
}
export function recover(cfg, {monthly=false, name, destination}={}, remote=drive(cfg)) {
  const stamp=join(cfg.state,'last-restore.json'), month=period(Date.now()).slice(0,7);
  if(monthly && existsSync(stamp) && read(stamp).month===month) return 'already checked';
  const files=index(cfg,remote);
  const latest=[...files.keys()].sort().at(-1);
  name ??= latest;
  requireOK(files.has(name),'no-backup');
  if(monthly) requireOK(Math.abs(Date.now()-archiveTime(cfg.job,name))<2*dayMS,'stale');
  const receipt=temporary(cfg.state,d=>{
    const archive=join(d,'archive.age'), copy=join(d,'decrypted.sqlite');
    const output=destination ? resolve(destination) : join(d,'isolated');
    requireOK(!existsSync(output),'destination');
    remote.get(name,archive);
    requireOK(statSync(archive).size===files.get(name).Size,'size');
    run('decrypt',cfg.age||'age',['-d','-i',cfg.identity,'-o',copy,archive]);
    run('restore',process.execPath,[snapshot,'restore',copy],{...process.env,DODIET_DATA:output});
    const hash=digest(copy);
    requireOK(hash===digest(join(output,'diary.sqlite')),'compare');
    return {name,sha256:digest(archive),hash,verified:new Date().toISOString()};
  });
  if(!destination && name===latest) save(stamp,{...receipt,month});
  return 'restore verified';
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const [, , op, settings, name, destination]=process.argv;
  try {
    const cfg=read(settings);
    if (op==='seal') seal(cfg);
    else if(op==='upload') upload(cfg);
    else if(op==='check'||op==='monthly') console.log(recover(cfg,{monthly:op==='monthly'}));
    else if(op==='restore' && name && destination) recover(cfg,{name,destination});
    else throw new Error('usage');
    console.log('DoDiet '+op+' complete');
  } catch(e) {
    const stage=/^[a-z-]{2,24}$/.test(e.message) ? e.message : 'configuration-or-io';
    console.error('DoDiet backup failed at '+stage+'. No credentials or diary content logged.');
    process.exitCode=1;
  }
}
