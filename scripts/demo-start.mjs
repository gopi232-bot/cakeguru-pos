// npm run demo — runs the Sunrise Bakes demo on :3300: the counter till at / and the owner dashboard at /dashboard.
// It uses only data/demo/; Cake Guru's live till on :3000 is untouched.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dbFile = root + 'data/demo/bakewise-demo.sqlite';
const env = { ...process.env, DB_PATH: dbFile };
if (!existsSync(dbFile) || process.argv.includes('--reset')) {
  const built = spawnSync(process.execPath, ['scripts/demo-build.mjs'], { cwd: root, env, stdio: 'inherit' });
  if (built.status !== 0) process.exit(built.status || 1);
}
const server = spawn(process.execPath, ['server/index.js'], { cwd: root, env: { ...env, PORT: '3300' }, stdio: ['ignore', 'ignore', 'inherit'] });
server.on('exit', code => { if (code) { console.error('The demo server stopped unexpectedly.'); process.exitCode = code; } });
const stop = () => server.kill();
process.once('SIGINT', stop); process.once('SIGTERM', stop);
console.log(`Sunrise Bakes demo is running. Press Ctrl+C to stop.

  Counter till:      http://localhost:3300
  Owner dashboard:   http://localhost:3300/dashboard

${readFileSync(root + 'data/demo/DEMO-LOGINS.txt', 'utf8').split('\n').slice(4).join('\n')}`);
