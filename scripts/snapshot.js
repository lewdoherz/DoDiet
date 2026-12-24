import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, copyFileSync, existsSync, fsyncSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { databasePath, owner } from '../lib/db.js';

process.umask(0o077);
const [action, file, recipient] = process.argv.slice(2);
const output = resolve(file || '.');
const dataDir = dirname(databasePath);
function check(db) {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok'
    || ![1,2,3,4,5,6,7,8,9].includes(version) || !owner(db))
    throw new Error('Not a complete supported DoDiet database.');
  if (version >= 2) {
    db.prepare('SELECT micros,measure,barcode,source,gtin FROM foods LIMIT 1').get();
    db.prepare('SELECT micros FROM targets').get();
  }
  if (version >= 3) {
    db.prepare('SELECT items,servings,yieldG,revision FROM recipes LIMIT 1').get();
    db.prepare('SELECT start,weekdays,active,items,revision FROM repeats LIMIT 1').get();
    db.prepare('SELECT rule,day,action FROM decisions LIMIT 1').get();
    db.prepare('SELECT source,day,meal,entry FROM copies LIMIT 1').get();
    if (!db.prepare('SELECT settings,revision FROM profile WHERE id=1').get()) throw new Error('Profile record missing.');
  }
  if (version >= 4) db.prepare('SELECT ratios FROM targets').get();
  if (version >= 5) {
    db.prepare('SELECT day,details,revision FROM journal LIMIT 1').get();
    db.prepare('SELECT entry,time FROM entry_times LIMIT 1').get();
    db.prepare('SELECT foodId FROM favorites LIMIT 1').get();
    db.prepare('SELECT day,settings,revision FROM target_log LIMIT 1').get();
    if (!db.prepare('SELECT settings,revision FROM dashboard WHERE id=1').get()) throw new Error('Dashboard missing.');
  }
  if(version>=6) {
    if(!db.prepare("SELECT uid FROM accounts WHERE id=1 AND login='owner' AND disabled=0").get()) throw new Error('Missing account owner.');
    db.prepare('SELECT supplement,basis FROM foods LIMIT 1').get();
    for(const table of ['foods','entries','recipes','repeats','decisions','copies','journal','entry_times','favorites','target_log','combos','planned','cycles','overrides','targets','dashboard','profile',
        ...(version>=7?['energy_log','activity_log','fasts','tracking_state']:[])]) {
      if(db.prepare('SELECT 1 FROM '+table+' t LEFT JOIN accounts a ON a.id=t.account WHERE a.id IS NULL OR a.invite IS NOT NULL LIMIT 1').get())
        throw new Error('Orphaned private data.');
    }
    for(const table of ['targets','dashboard','profile']) if(db.prepare('SELECT 1 FROM accounts a LEFT JOIN '+table+' t ON a.id=t.account WHERE a.invite IS NULL AND t.id IS NULL LIMIT 1').get())
      throw new Error('Account settings missing.');
  }
  if(version>=7) {
    db.prepare('SELECT day,settings FROM energy_log LIMIT 1').get();
    db.prepare('SELECT id,day,name,kcal,extra FROM activity_log LIMIT 1').get();
    db.prepare('SELECT revision FROM tracking_state LIMIT 1').get();
    if(db.prepare(`SELECT 1 FROM (
        SELECT id,day,start,end,offset,lead(start) OVER (PARTITION BY account ORDER BY start) AS following FROM fasts
      ) WHERE (day IS NULL)<>(end IS NULL) OR offset NOT BETWEEN -840 AND 840
        OR (following IS NOT NULL AND (end IS NULL OR end>following)) LIMIT 1`).get())
      throw new Error('Invalid fasting intervals.');
  }
  if(version>=9) {
    for(const table of ['devices','sensor_days','measurement_rules']){
      if(db.prepare('SELECT 1 FROM '+table+' t LEFT JOIN accounts a ON a.id=t.account WHERE a.id IS NULL OR a.invite IS NOT NULL LIMIT 1').get())
        throw Error('Invalid device record owner.');
    }
    db.prepare('SELECT ownerRevision,id,name,state,secret,revision,generation,expires,challenge FROM devices LIMIT 1').get();
    db.prepare('SELECT device,kind,day FROM sensor_days LIMIT 1').get();
    db.prepare('SELECT day,revision FROM measurement_rules LIMIT 1').get();
    if(db.prepare('SELECT 1 FROM measurement_rules WHERE NOT json_valid(settings) LIMIT 1').get() ||
      db.prepare('SELECT 1 FROM sensor_days WHERE NOT json_valid(records) LIMIT 1').get() ||
      db.prepare('SELECT 1 FROM devices WHERE NOT json_valid(settings) OR NOT json_valid(history) LIMIT 1').get())
      throw Error('Invalid device records.');
  }
  if(version>=8) {
    for(const table of ['wellness','observations','progress','receipts','annotations']) {
      if(db.prepare('SELECT 1 FROM '+table+' t LEFT JOIN accounts a ON a.id=t.account WHERE a.id IS NULL OR a.invite IS NOT NULL LIMIT 1').get())
        throw Error('Missing record owner.');
    }
    for(const row of db.prepare('SELECT digest,image FROM progress').iterate()) {
      if(createHash('sha256').update(row.image).digest('hex')!==row.digest) throw Error('Photo verification failed.');
    }
  }
  for (const table of ['foods','entries','targets']) db.prepare('SELECT * FROM ' + table + ' LIMIT 1').get();
}
function validate(path) {
  const db = new DatabaseSync(path, {readOnly:true});
  try { check(db); } finally { db.close(); }
}
function backup() {
  if (existsSync(output)) throw new Error('Output path already exists. Choose a new name.');
  if (recipient && (!recipient.startsWith('age1') || !file.endsWith('.age')))
    throw new Error('Supply a public age recipient and a .age filename.');
  if (!recipient && !file.endsWith('.sqlite')) throw new Error('Use .sqlite for a plaintext snapshot.');
  const db = new DatabaseSync(databasePath, {readOnly:true, timeout:5000});
  const folder = mkdtempSync(join(dataDir, '.backup-'));
  const temp = join(folder, 'snapshot.sqlite');
  try {
    // A consistent standalone snapshot, including committed data from the WAL.
    db.prepare('VACUUM INTO ?').run(temp);
    validate(temp);
    if (recipient) {
      const fd = openSync(output, 'wx', 0o600);
      let complete = false;
      try {
        const result = spawnSync('age', ['-r', recipient, temp], {stdio:['ignore',fd,'inherit'],windowsHide:true});
        if (result.error) throw result.error;
        if (result.status !== 0) throw new Error('age encryption failed.');
        fsyncSync(fd);
        complete = true;
      } finally {
        closeSync(fd);
        if (!complete) unlinkSync(output);
      }
      // Optional local receipt for comparing a restore with this exact WAL snapshot.
      // Keep it separate from the encrypted file and never send it to Drive.
      if (process.env.DODIET_SNAPSHOT_RECEIPT) {
        writeFileSync(process.env.DODIET_SNAPSHOT_RECEIPT,
          createHash('sha256').update(readFileSync(temp)).digest('hex'),
          {flag:'wx',mode:0o600});
      }
    } else copyFileSync(temp, output, constants.COPYFILE_EXCL);
  } finally {
    db.close();
    for (const suffix of ['','-wal','-shm','-journal']) if (existsSync(temp + suffix)) unlinkSync(temp + suffix);
    rmdirSync(folder);
  }
  console.log(recipient ? 'Encrypted backup written.' : 'Plaintext snapshot written. Keep it private.');
}
function restore() {
  if (['','-wal','-shm','-journal'].some(ext => existsSync(databasePath + ext)))
    throw new Error('Restore requires a fresh data directory. Existing diary left untouched.');
  if (['-wal','-shm','-journal'].some(ext => existsSync(output + ext)))
    throw new Error('Restore only from a standalone snapshot.');
  validate(output);
  mkdirSync(dataDir, {recursive:true,mode:0o700});
  copyFileSync(output, databasePath, constants.COPYFILE_EXCL);
  validate(databasePath);
  console.log('Restored and checked the diary. Use the password valid at backup time.');
}
try {
  if (file && action === 'backup') backup();
  else if (file && action === 'restore' && !recipient) restore();
  else throw new Error('Usage: node scripts/snapshot.js backup FILE.sqlite | backup FILE.age RECIPIENT | restore FILE.sqlite');
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
