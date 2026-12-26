const { DatabaseSync } = require('node:sqlite');

// Tests set DB_FILE so they never touch the real database
const db = new DatabaseSync(process.env.DB_FILE || 'data.sqlite');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin'))
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'live'
  );

  CREATE TABLE IF NOT EXISTS balls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL REFERENCES matches(id),
    seq INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    over_no INTEGER NOT NULL,
    ball_in_over INTEGER NOT NULL,
    runs INTEGER NOT NULL,
    is_wicket INTEGER NOT NULL DEFAULT 0,
    commentary TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (match_id, seq)
  );
`);

// Older databases were created before balls had a batter column. Add it once.
const ballColumns = db.prepare('PRAGMA table_info(balls)').all();
if (!ballColumns.some((col) => col.name === 'batter')) {
  db.exec('ALTER TABLE balls ADD COLUMN batter TEXT');
}

// Create the always-live demo match once
db.prepare(
  "INSERT OR IGNORE INTO matches (id, title) VALUES ('demo', 'Demo Match: Team A vs Team B')"
).run();

module.exports = db;