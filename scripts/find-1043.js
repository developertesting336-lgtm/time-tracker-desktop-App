const Database = require('better-sqlite3');
const path = require('path');
const appData = process.env.APPDATA;
const dbPath = path.join(appData, 'time-tracker', 'time-tracker.db');
const db = new Database(dbPath);

console.log('--- All activity_logs rows (summary) ---');
const all = db.prepare('SELECT id, app_name, title, started_at, ended_at, duration_ms, category FROM activity_logs ORDER BY started_at ASC').all();
for (const r of all) {
  const d = new Date(r.started_at);
  const timeStr = d.toLocaleTimeString();
  if (r.duration_ms > 3600000 || r.title.includes('Antigravity') || timeStr.includes('10:43')) {
    console.log(`[${timeStr}] ID: ${r.id} | App: ${r.app_name} | Title: ${r.title} | Duration: ${r.duration_ms}ms (${Math.round(r.duration_ms/1000)}s) | Category: ${r.category}`);
  }
}

console.log('\n--- Checking 10:43 specific rows ---');
for (const r of all) {
  const d = new Date(r.started_at);
  const timeStr = `${d.getHours()}:${d.getMinutes()}:${d.getSeconds()}`;
  if (timeStr.includes('10:43') || (r.started_at > 1731900000000 && r.started_at < 1795000000000)) {
    // print some
  }
}

// Print first 5 rows and rows with huge duration
console.log('\n--- Rows with duration > 10 minutes ---');
const huge = db.prepare('SELECT id, app_name, title, started_at, ended_at, duration_ms, category FROM activity_logs WHERE duration_ms > 600000').all();
console.log(huge.map(r => ({
  id: r.id,
  app: r.app_name,
  title: r.title,
  started_at: new Date(r.started_at).toLocaleTimeString(),
  ended_at: r.ended_at ? new Date(r.ended_at).toLocaleTimeString() : null,
  duration_ms: r.duration_ms,
  duration_human: `${Math.floor(r.duration_ms/60000)}m ${Math.round((r.duration_ms%60000)/1000)}s`,
  category: r.category
})));
