import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';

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
  if (version > 5) throw new Error('Newer database version. Upgrade DoDiet first.');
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
  return db;
}

export function owner(db) {
  return db.prepare('SELECT salt,digest FROM owner WHERE id=1').get();
}
function derive(password, salt) {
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
}
export async function verify(account, password) {
  return !!account && typeof password === 'string' && password.length <= 256
    && timingSafeEqual(await derive(password, account.salt), account.digest);
}
