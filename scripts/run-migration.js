const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dbPath = path.join(process.env.APPDATA, 'time-tracker', 'time-tracker.db');
console.log('Migrating DB at:', dbPath);

if (!fs.existsSync(dbPath)) {
  console.error('Database not found at:', dbPath);
  process.exit(1);
}

const db = new Database(dbPath);

// 1. Row count before
const beforeCount = db.prepare('SELECT COUNT(*) as count FROM activity_logs').get().count;
console.log('Activity row count BEFORE migration:', beforeCount);

// 2. Backup DB
const backupPath = path.join(process.env.APPDATA, 'time-tracker', `time-tracker.backup-${Date.now()}.db`);
try {
  db.prepare('VACUUM INTO ?').run(backupPath);
  console.log('Database successfully backed up to:', backupPath);
} catch (err) {
  fs.copyFileSync(dbPath, backupPath);
  console.log('Direct copy backup created at:', backupPath);
}

// 3. Delete activity rows from before today's fix because durations are wrong
db.prepare('DELETE FROM activity_logs').run();

// 4. Row count after
const afterCount = db.prepare('SELECT COUNT(*) as count FROM activity_logs').get().count;
console.log('Activity row count AFTER migration:', afterCount);

// 5. Record migration flag in settings table
db.prepare(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )
`).run();

db.prepare(`
  INSERT INTO settings (key, value) VALUES ('migration_activity_cleanup_v3', 'true')
  ON CONFLICT(key) DO UPDATE SET value = 'true'
`).run();

db.close();
console.log('Migration complete!');
