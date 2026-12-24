// Run only on a verified, standalone v5 through v9 snapshot in a private staging directory.
// Do not point this at the running database. Nothing is served or printed from the diary.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,copyFileSync,existsSync,rmSync,constants} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {openDatabase} from '../lib/db.js';
import {isDeepStrictEqual} from 'node:util';

process.umask(0o077);
const source=resolve(process.argv[2]||'.');
if(process.argv.length!==3||!source.endsWith('.sqlite')||!existsSync(source)||
    ['-wal','-shm','-journal'].some(suffix=>existsSync(source+suffix)))
  throw Error('Supply one standalone .sqlite snapshot without sidecars.');
const folder=mkdtempSync(join(dirname(source),'.rehearsal-'));
const version=db=>db.prepare('PRAGMA user_version').get().user_version;
const intact=db=>db.prepare('PRAGMA integrity_check').get().integrity_check==='ok';
let before,after;
try {
  const copy=join(folder,'diary.sqlite');
  const original=join(folder,'original.sqlite');
  copyFileSync(source,original,constants.COPYFILE_EXCL);
  copyFileSync(original,copy,constants.COPYFILE_EXCL);
  before=new DatabaseSync(original,{readOnly:true});
  const v=version(before);
  if(![5,6,7,8,9].includes(v)||!intact(before)||!before.prepare('SELECT 1 FROM owner WHERE id=1').get())
    throw Error('Expected a complete v5 through v9 snapshot.');
  after=openDatabase(copy);
  if(version(after)!==9||!intact(after)||after.prepare('SELECT count(*) n FROM accounts').get().n!==(v===5?1:before.prepare('SELECT count(*) n FROM accounts').get().n)||
      !after.prepare("SELECT 1 FROM accounts WHERE id=1 AND login='owner' AND disabled=0").get())
    throw Error('Check migrated schema and owner.');
  for(const table of ['owner','targets','entries','foods','profile','recipes','repeats','decisions','copies',
    'dashboard','journal','favorites','target_log','entry_times','sqlite_sequence',
    ...(v>=9?['devices','sensor_days','measurement_rules']:[]),
    ...(v>=8?['wellness','observations','progress','receipts','annotations']:[]),
    ...(v>=7?['energy_log','activity_log','fasts','tracking_state']:[]),
    ...(v>=6?['accounts','planned','cycles','overrides','combos']:[])]) {
    if(v===5&&table!=='owner'&&table!=='sqlite_sequence'&&after.prepare('SELECT 1 FROM '+table+' WHERE account IS NOT 1 LIMIT 1').get())
      throw Error('Ownership mismatch.');
    const keys=before.prepare('PRAGMA table_xinfo('+table+')').all().map(c=>c.name);
    if(!keys.every(k=>/^[A-Za-z_]+$/.test(k))) throw Error('Unexpected schema.');
    const sql='SELECT '+keys.join(',')+' FROM '+table+(table==='sqlite_sequence'?(v===5?" WHERE name<>'accounts' ORDER BY name":" ORDER BY name"):' ORDER BY rowid');
    const rows=after.prepare(sql).iterate();
    for(const old of before.prepare(sql).iterate()) {
      const row=rows.next();
      if(row.done||!isDeepStrictEqual(row.value,old)) throw Error('Original field mismatch in '+table);
    }
    if(!rows.next().done) throw Error('Unexpected additional records in '+table);
  }
  if(v<7) for(const table of ['energy_log','activity_log','fasts','tracking_state'])
    if(after.prepare('SELECT 1 FROM '+table+' LIMIT 1').get()) throw Error('Unexpected tracking data.');
  if(v<9) for(const table of ['devices','sensor_days','measurement_rules'])
    if(after.prepare('SELECT 1 FROM '+table+' LIMIT 1').get())throw Error('Unexpected device records.');
  if(v<8) for(const table of ['wellness','observations','progress','receipts','annotations'])
    if(after.prepare('SELECT 1 FROM '+table+' LIMIT 1').get()) throw Error('Unexpected additional records.');
  console.log('v'+v+' to v8 rehearsal passed. Original owner, account scope, sequences, records and integrity verified.');
} finally {
  after?.close();before?.close();
  rmSync(folder,{recursive:true,force:true});
}
