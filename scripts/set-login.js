// npm run set-login -- <staff name> <email or phone> [password] [--reset-codes]
// Gives someone dashboard sign-in from the server console (e.g. the owner, on a new cloud server).
// With no password given, one is made and shown once. --reset-codes turns their one-time codes off (a lost phone).
import { randomBytes } from 'node:crypto';
import { db, normLogin, setPassword } from '../server/db.js';

const reset = process.argv.includes('--reset-codes');
const [name, loginArg, given] = process.argv.slice(2).filter(a => a !== '--reset-codes');
const password = given || randomBytes(9).toString('base64url');
if (!name || !loginArg) {
  console.log('Usage: npm run set-login -- "<staff name>" <email or phone> [password] [--reset-codes]');
  process.exit(1);
}
const u = db.prepare('SELECT * FROM users WHERE name = ? COLLATE NOCASE AND active = 1').get(name);
if (!u) { console.log(`No active staff member called "${name}".`); process.exit(1); }
const login = normLogin(loginArg);
if (!login) { console.log('Use an email address or a 10-digit mobile number.'); process.exit(1); }
const clash = db.prepare('SELECT name FROM users WHERE login = ? AND id != ?').get(login, u.id);
if (clash) { console.log(`${clash.name} already signs in with ${login}.`); process.exit(1); }
try { setPassword(u.id, password); } catch (e) { console.log(e.message); process.exit(1); }
db.prepare('UPDATE users SET login = ?, must_change_password = 1 WHERE id = ?').run(login, u.id);
db.prepare("DELETE FROM sessions WHERE user_id = ? AND app = 'dash'").run(u.id);
if (reset) db.prepare('UPDATE users SET totp_on = 0, totp_secret = NULL, totp_last = NULL WHERE id = ?').run(u.id);
if (!given) console.log(`Temporary password (shown once, changed at the first sign-in): ${password}`);
console.log(`${u.name} can now sign in to the dashboard (/dashboard) as ${login}. They will be asked to choose their own password.`);
