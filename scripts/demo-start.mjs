// npm run demo — runs the Sunrise Bakes demo: the till on :3300 and the owner dashboard on :3310.
// Both use only data/demo/ and the demo's own PostgreSQL schema; Cake Guru's live servers on :3000/:3110 are untouched.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dbFile = root + 'data/demo/bakewise-demo.sqlite';
const env = { ...process.env, DB_PATH: dbFile, CG_SCHEMA: process.env.DEMO_SCHEMA || 'bakewise_demo' };
if (!existsSync(dbFile) || process.argv.includes('--reset')) {
  const built = spawnSync(process.execPath, ['scripts/demo-build.mjs'], { cwd: root, env, stdio: 'inherit' });
  if (built.status !== 0) process.exit(built.status || 1);
}
const children = [
  spawn(process.execPath, ['server/index.js'], { cwd: root, env: { ...env, PORT: '3300' }, stdio: ['ignore', 'ignore', 'inherit'] }),
  spawn(process.execPath, ['server/integrated/start.js'], { cwd: root, env: { ...env, NEXT_PORT: '3310' }, stdio: ['ignore', 'ignore', 'inherit'] }),
];
const stop = () => { for (const c of children) c.kill(); };
for (const c of children) c.on('exit', code => { if (code) { console.error('A demo server stopped unexpectedly; stopping the demo.'); stop(); process.exitCode = code; } });
process.once('SIGINT', stop); process.once('SIGTERM', stop);
console.log(`Sunrise Bakes demo is running. Press Ctrl+C to stop.

  Counter till:      http://localhost:3300
  Owner dashboard:   http://localhost:3310/dashboard

${readFileSync(root + 'data/demo/DEMO-LOGINS.txt', 'utf8').split('\n').slice(4, 26).join('\n')}`);
