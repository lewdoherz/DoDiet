// Run only on a verified, standalone v5 snapshot in a private staging directory.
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
  if(version(before)!==5||!intact(before)||!before.prepare('SELECT 1 FROM owner WHERE id=1').get())
    throw Error('Expected a complete v5 snapshot.');
  after=openDatabase(copy);
  if(version(after)!==6||!intact(after)||after.prepare('SELECT count(*) n FROM accounts').get().n!==1||
      !after.prepare("SELECT 1 FROM accounts WHERE id=1 AND login='owner' AND disabled=0").get())
    throw Error('Check migrated schema and owner.');
  for(const table of ['owner','targets','entries','foods','profile','recipes','repeats','decisions','copies',
    'dashboard','journal','favorites','target_log','entry_times','sqlite_sequence']) {
    if(table!=='owner'&&table!=='sqlite_sequence'&&after.prepare('SELECT 1 FROM '+table+' WHERE account IS NOT 1 LIMIT 1').get())
      throw Error('Ownership mismatch.');
    const keys=before.prepare('PRAGMA table_xinfo('+table+')').all().map(c=>c.name);
    if(!keys.every(k=>/^[A-Za-z_]+$/.test(k))) throw Error('Unexpected schema.');
    const sql='SELECT '+keys.join(',')+' FROM '+table+(table==='sqlite_sequence'?" WHERE name<>'accounts' ORDER BY name":' ORDER BY rowid');
    const rows=after.prepare(sql).iterate();
    for(const old of before.prepare(sql).iterate()) {
      const row=rows.next();
      if(row.done||!isDeepStrictEqual(row.value,old)) throw Error('Original field mismatch in '+table);
    }
    if(!rows.next().done) throw Error('Unexpected additional records in '+table);
  }
  console.log('v5 to v6 rehearsal passed. Original owner, account scope, sequences, records and integrity verified.');
} finally {
  after?.close();before?.close();
  rmSync(folder,{recursive:true,force:true});
}
