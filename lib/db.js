import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { scrypt, randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';

export const databasePath = resolve(process.env.DODIET_DATA || fileURLToPath(new URL('../data', import.meta.url)), 'diary.sqlite');

export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function openDatabase(filename = databasePath) {
  mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename, { timeout: 5000 });
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > 9) throw new Error('Newer database version. Upgrade DoDiet first.');
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
  if (!version) db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE owner (
      id INTEGER PRIMARY KEY CHECK(id=1), salt BLOB NOT NULL, digest BLOB NOT NULL
    ) STRICT;
    CREATE TABLE targets (
      id INTEGER PRIMARY KEY CHECK(id=1), kcal REAL, protein REAL, carbs REAL, fat REAL
    ) STRICT;
    INSERT INTO targets VALUES(1,2000,100,250,67);
    CREATE TABLE foods (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
      base REAL, kcal REAL, protein REAL, carbs REAL, fat REAL, revision INTEGER DEFAULT 1
    ) STRICT;
    CREATE TABLE entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, meal TEXT NOT NULL,
      foodId TEXT NOT NULL, snapshot TEXT NOT NULL, amount REAL NOT NULL,
      unit INTEGER NOT NULL, revision INTEGER DEFAULT 1
    ) STRICT;
    CREATE INDEX entries_day ON entries(day);
    CREATE INDEX entries_recent ON entries(foodId, id);
    PRAGMA user_version = 1;
    COMMIT;
  `);
  if (version < 2) {
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE targets ADD COLUMN micros TEXT NOT NULL DEFAULT '{}';
        ALTER TABLE foods ADD COLUMN micros TEXT NOT NULL DEFAULT '{}';
        ALTER TABLE foods ADD COLUMN measure TEXT NOT NULL DEFAULT 'g' CHECK(measure IN ('g','ml'));
        ALTER TABLE foods ADD COLUMN barcode TEXT;
        ALTER TABLE foods ADD COLUMN source TEXT;
        ALTER TABLE foods ADD COLUMN gtin TEXT GENERATED ALWAYS AS
          (CASE WHEN barcode IS NOT NULL THEN substr('00000000000000'||barcode,-14) END) VIRTUAL;
        CREATE UNIQUE INDEX foods_gtin ON foods(gtin);
        PRAGMA user_version = 2;
        COMMIT;
      `);
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }
  if (version < 3) {
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE recipes (
          id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
          servings REAL NOT NULL CHECK(servings > 0), yieldG REAL CHECK(yieldG > 0),
          items TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
        ) STRICT;
        CREATE TABLE repeats (
          id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, meal TEXT NOT NULL,
          start TEXT NOT NULL, weekdays TEXT NOT NULL, items TEXT NOT NULL,
          active INTEGER NOT NULL DEFAULT 1, revision INTEGER NOT NULL DEFAULT 1
        ) STRICT;
        CREATE TABLE decisions (
          rule INTEGER NOT NULL, day TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('log','skip')),
          PRIMARY KEY(rule,day)
        ) STRICT;
        CREATE TABLE copies (
          source INTEGER NOT NULL, day TEXT NOT NULL, meal TEXT NOT NULL,
          entry INTEGER NOT NULL UNIQUE, PRIMARY KEY(source,day,meal)
        ) STRICT;
        CREATE TABLE profile (
          id INTEGER PRIMARY KEY CHECK(id=1), settings TEXT NOT NULL, revision INTEGER NOT NULL
        ) STRICT;
        INSERT INTO profile VALUES(1,'null',0);
        PRAGMA user_version = 3;
        COMMIT;
      `);
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }
  if (version < 4) {
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        ALTER TABLE targets ADD COLUMN ratios TEXT;
        PRAGMA user_version = 4;
        COMMIT;
      `);
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }
  if (version < 5) {
    try {
      // Leave every legacy table intact. The original targets are the undated baseline.
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE journal (day TEXT PRIMARY KEY, details TEXT NOT NULL, revision INTEGER NOT NULL) STRICT;
        CREATE TABLE entry_times (entry INTEGER PRIMARY KEY, time TEXT NOT NULL) STRICT;
        CREATE TRIGGER remove_time AFTER DELETE ON entries BEGIN DELETE FROM entry_times WHERE entry=old.id; END;
        CREATE TABLE favorites (foodId TEXT PRIMARY KEY) STRICT;
        CREATE TABLE target_log (day TEXT PRIMARY KEY, settings TEXT NOT NULL, revision INTEGER NOT NULL UNIQUE) STRICT;
        CREATE TABLE dashboard (id INTEGER PRIMARY KEY CHECK(id=1), settings TEXT NOT NULL, revision INTEGER NOT NULL) STRICT;
        INSERT INTO dashboard VALUES(1,'{}',0);
        PRAGMA user_version = 5;
        COMMIT;
      `);
    } catch(error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }
  if (version < 6) {
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE accounts (
          id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE, login TEXT NOT NULL UNIQUE,
          salt BLOB, digest BLOB, invite BLOB, expires INTEGER, recovery BLOB,
          disabled INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1
        ) STRICT;
      `);
      // The original owner retains its original password record, including on a new local setup.
      db.prepare("INSERT INTO accounts(id,uid,login) VALUES(1,?,'owner')").run(randomUUID());
      for (const table of ['foods','entries','recipes','repeats','entry_times'])
        db.exec('ALTER TABLE '+table+' ADD COLUMN account INTEGER NOT NULL DEFAULT 1');
      db.exec(`
        DROP INDEX foods_gtin;
        CREATE UNIQUE INDEX foods_gtin ON foods(account,gtin);
        ALTER TABLE foods ADD COLUMN supplement INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE foods ADD COLUMN basis TEXT NOT NULL DEFAULT 'unknown';
        CREATE INDEX diary_days ON entries(account,day);
        CREATE INDEX library ON foods(account,id);
        CREATE TABLE combos (id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL,
          name TEXT NOT NULL, items TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1) STRICT;
        CREATE TABLE planned (id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL,
          day TEXT NOT NULL, meal TEXT NOT NULL, name TEXT NOT NULL, items TEXT NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1) STRICT;
        CREATE INDEX planned_days ON planned(account,day);
        CREATE TABLE cycles (account INTEGER NOT NULL, day TEXT NOT NULL, settings TEXT NOT NULL,
          revision INTEGER NOT NULL, PRIMARY KEY(account,day)) STRICT;
        CREATE TABLE overrides (account INTEGER NOT NULL, day TEXT NOT NULL, settings TEXT NOT NULL,
          revision INTEGER NOT NULL, PRIMARY KEY(account,day)) STRICT;
      `);
      const schemas={
        targets:'id INTEGER CHECK(id=1), kcal REAL, protein REAL, carbs REAL, fat REAL, micros TEXT NOT NULL, ratios TEXT, PRIMARY KEY(account,id)',
        profile:'id INTEGER CHECK(id=1), settings TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(account,id)',
        dashboard:'id INTEGER CHECK(id=1), settings TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(account,id)',
        journal:'day TEXT NOT NULL, details TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(account,day)',
        favorites:'foodId TEXT NOT NULL, PRIMARY KEY(account,foodId)',
        target_log:'day TEXT NOT NULL, settings TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(account,day), UNIQUE(account,revision)',
        decisions:"rule INTEGER NOT NULL, day TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('log','skip')), PRIMARY KEY(account,rule,day)",
        copies:'source INTEGER NOT NULL, day TEXT NOT NULL, meal TEXT NOT NULL, entry INTEGER NOT NULL UNIQUE, PRIMARY KEY(account,source,day,meal)'
      };
      for(const [name,columns] of Object.entries(schemas)) db.exec(`
        ALTER TABLE ${name} RENAME TO old_table;
        CREATE TABLE ${name} (account INTEGER NOT NULL, ${columns}) STRICT;
        INSERT INTO ${name} SELECT 1,* FROM old_table ORDER BY rowid;
        DROP TABLE old_table;
      `);
      db.exec('PRAGMA user_version=6; COMMIT');
    } catch(error) {
      if(db.isTransaction) db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }
  if(version < 7) {
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE tracking_state (account INTEGER PRIMARY KEY, revision INTEGER NOT NULL) STRICT;
        CREATE TABLE energy_log (
          account INTEGER NOT NULL, day TEXT NOT NULL, settings TEXT NOT NULL, PRIMARY KEY(account,day)
        ) STRICT;
        CREATE TABLE activity_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL, day TEXT NOT NULL,
          name TEXT NOT NULL, kcal INTEGER NOT NULL CHECK(kcal>0), extra INTEGER NOT NULL CHECK(extra IN (0,1))
        ) STRICT;
        CREATE INDEX activity_date ON activity_log(account,day);
        CREATE TABLE fasts (
          id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL, start INTEGER NOT NULL,
          end INTEGER CHECK(end>start), offset INTEGER NOT NULL, day TEXT
        ) STRICT;
        CREATE UNIQUE INDEX active_timer ON fasts(account) WHERE end IS NULL;
        CREATE INDEX fast_date ON fasts(account,day);
        PRAGMA user_version=7;
        COMMIT;
      `);
    } catch(error) {
      if(db.isTransaction) db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }
  if(version<8) {
    try {
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE wellness (account INTEGER PRIMARY KEY,settings TEXT NOT NULL,revision INTEGER NOT NULL) STRICT;
        CREATE TABLE observations (id INTEGER PRIMARY KEY AUTOINCREMENT,account INTEGER NOT NULL,day TEXT NOT NULL,time TEXT NOT NULL,
          metric TEXT NOT NULL,value REAL NOT NULL,extra TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1) STRICT;
        CREATE INDEX observation_days ON observations(account,day,time);
        CREATE TABLE progress (id INTEGER PRIMARY KEY AUTOINCREMENT,account INTEGER NOT NULL,day TEXT NOT NULL,
          view TEXT NOT NULL,measurements TEXT NOT NULL,image BLOB NOT NULL,digest TEXT NOT NULL,
          UNIQUE(account,day,view), CHECK(length(image) BETWEEN 20 AND 98304)) STRICT;
        CREATE TABLE receipts (account INTEGER NOT NULL,token TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL,
          PRIMARY KEY(account,token)) STRICT;
        CREATE TABLE annotations (account INTEGER NOT NULL,day TEXT NOT NULL,caption TEXT NOT NULL,
          revision INTEGER NOT NULL,PRIMARY KEY(account,day)) STRICT;
        PRAGMA user_version=8;
        COMMIT;`);
    } catch(error) {
      if(db.isTransaction) db.exec('ROLLBACK');
      db.close();throw error;
    }
  }
  if(version<9) {
    try {
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE devices (
          account INTEGER NOT NULL, id TEXT NOT NULL, ownerRevision INTEGER NOT NULL,
          name TEXT NOT NULL, secret TEXT NOT NULL, challenge TEXT NOT NULL, state TEXT NOT NULL,
          expires INTEGER NOT NULL, settings TEXT NOT NULL, revision INTEGER NOT NULL,
          generation INTEGER NOT NULL, history TEXT NOT NULL, PRIMARY KEY(account,id)
        ) STRICT;
        CREATE TABLE sensor_days (
          account INTEGER NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL, device TEXT NOT NULL,
          records TEXT NOT NULL, PRIMARY KEY(account,kind,day)
        ) STRICT;
        CREATE INDEX sensor_dates ON sensor_days(account,day);
        CREATE TABLE measurement_rules (
          account INTEGER NOT NULL, day TEXT NOT NULL, settings TEXT NOT NULL, revision INTEGER NOT NULL,
          PRIMARY KEY(account,day)
        ) STRICT;
        PRAGMA user_version=9;
        COMMIT;`);
    } catch(error) {
      if(db.isTransaction)db.exec('ROLLBACK');
      db.close();throw error;
    }
  }
  return db;
}

// This facade only accepts explicitly account-bound statements. The caller derives
// the account from the server session. Never accept a scope from a request body.
const scopes=new WeakSet();
export function scope(db,id=1) {
  if(scopes.has(db)) return db;
  if(!Number.isSafeInteger(id) || id<1) throw new Error('Missing account');
  const view={
    id,
    prepare(sql) {
      if(!sql.includes(':account')) throw new Error('Unscoped diary query');
      const statement=db.prepare(sql);
      const binding={':account':id};
      return Object.fromEntries(['get','all','run'].map(key=>[key,(...args)=>statement[key](binding,...args)]));
    },
    exec(tx) {
      if(!['BEGIN IMMEDIATE','COMMIT','ROLLBACK'].includes(tx)) throw new Error('Invalid transaction');
      db.exec(tx);
    },
    get isTransaction(){return db.isTransaction;}
  };
  scopes.add(view);
  return Object.freeze(view);
}

export function owner(db) {
  return db.prepare('SELECT salt,digest FROM owner WHERE id=1').get();
}
export function derive(password, salt) {
  return promisify(scrypt)(password, salt, 64, { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 });
}
export async function setPassword(db, password, replace = false) {
  if (typeof password !== 'string' || password.trim().length < 12 || password.length > 256)
    throw new Problem(400, 'Use a password of 12 to 256 characters.');
  const salt = randomBytes(16);
  const digest = await derive(password, salt);
  const query = replace ? 'INSERT OR REPLACE' : 'INSERT OR IGNORE';
  if (!db.prepare(query + ' INTO owner VALUES (1,?,?)').run(salt, digest).changes)
    throw new Problem(409, 'The diary already has a password. Please sign in.');
  if(replace) db.exec('UPDATE accounts SET recovery=NULL,revision=revision+1 WHERE id=1');
}
export async function verify(account, password) {
  return !!account && typeof password === 'string' && password.length <= 256
    && timingSafeEqual(await derive(password, account.salt), account.digest);
}
