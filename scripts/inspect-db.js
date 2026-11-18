const Database = require('better-sqlite3');
const path = require('path');
const appData = process.env.APPDATA;

['time-tracker', 'Electron'].forEach(dir => {
  const dbPath = path.join(appData, dir, 'time-tracker.db');
  console.log('=== Checking:', dbPath, '===');
  try {
    const db = new Database(dbPath);
    const count = db.prepare('SELECT COUNT(*) as count FROM activity_logs').get();
    console.log('activity_logs count:', count.count);
    const settings = db.prepare('SELECT * FROM settings').all();
    console.log('settings:', settings);
    const antigravity = db.prepare("SELECT * FROM activity_logs WHERE title LIKE '%Antigravity%' OR app_name LIKE '%Antigravity%' ORDER BY started_at DESC LIMIT 5").all();
    console.log('Antigravity rows:', antigravity);
    const samples = db.prepare('SELECT * FROM activity_logs ORDER BY started_at DESC LIMIT 5').all();
    console.log('Sample rows:', samples);
    db.close();
  } catch (err) {
    console.error('Error for', dir, err.message);
  }
});
