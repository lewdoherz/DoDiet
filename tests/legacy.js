// Convert a disposable synthetic one-owner fixture back to the actual v5 table shapes.
// This is strictly for migration tests. Releases roll back by restoring a pre-upgrade snapshot.
export function legacy(db) {
  if(db.prepare('SELECT count(*) n FROM accounts').get().n!==1) throw Error('Use a single synthetic owner');
  db.exec(`BEGIN;
    DROP TABLE devices; DROP TABLE sensor_days; DROP TABLE measurement_rules;
    DROP TABLE wellness; DROP TABLE observations; DROP TABLE annotations; DROP TABLE receipts; DROP TABLE progress;
    DROP TABLE energy_log; DROP TABLE activity_log; DROP TABLE fasts; DROP TABLE tracking_state;
    DROP TABLE accounts; DROP TABLE combos; DROP TABLE planned; DROP TABLE cycles; DROP TABLE overrides;
    DROP INDEX foods_gtin; DROP INDEX library; DROP INDEX diary_days;
    ALTER TABLE foods DROP COLUMN supplement; ALTER TABLE foods DROP COLUMN basis;
    CREATE UNIQUE INDEX foods_gtin ON foods(gtin);
    ALTER TABLE foods DROP COLUMN account; ALTER TABLE entries DROP COLUMN account;
    ALTER TABLE recipes DROP COLUMN account; ALTER TABLE repeats DROP COLUMN account;
    ALTER TABLE entry_times DROP COLUMN account;`);
  const tables={
    profile:'id INTEGER PRIMARY KEY CHECK(id=1), settings TEXT NOT NULL, revision INTEGER NOT NULL',
    dashboard:'id INTEGER PRIMARY KEY CHECK(id=1), settings TEXT NOT NULL, revision INTEGER NOT NULL',
    targets:'id INTEGER PRIMARY KEY CHECK(id=1), kcal REAL, protein REAL, carbs REAL, fat REAL, micros TEXT NOT NULL DEFAULT \'{}\', ratios TEXT',
    journal:'day TEXT PRIMARY KEY, details TEXT NOT NULL, revision INTEGER NOT NULL',
    target_log:'day TEXT PRIMARY KEY, settings TEXT NOT NULL, revision INTEGER NOT NULL UNIQUE',
    favorites:'foodId TEXT PRIMARY KEY',
    decisions:"rule INTEGER NOT NULL, day TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('log','skip')), PRIMARY KEY(rule,day)",
    copies:'source INTEGER NOT NULL, day TEXT NOT NULL, meal TEXT NOT NULL, entry INTEGER NOT NULL UNIQUE, PRIMARY KEY(source,day,meal)'
  };
  for(const [name,cols] of Object.entries(tables)) {
    db.exec('ALTER TABLE '+name+' RENAME TO src; CREATE TABLE '+name+' ('+cols+') STRICT');
    const keys=db.prepare('PRAGMA table_info('+name+')').all().map(c=>c.name);
    db.exec('INSERT INTO '+name+' SELECT '+keys.join(',')+' FROM src; DROP TABLE src');
  }
  db.exec('PRAGMA user_version=5; COMMIT');
}
