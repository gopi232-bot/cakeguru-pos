// npm run set-login -- <staff name> <email or phone> <password>
// Gives someone dashboard sign-in from the server console (e.g. the owner, on a new cloud server).
import { db, normLogin, setPassword } from '../server/db.js';

const [name, loginArg, password] = process.argv.slice(2);
if (!name || !loginArg || !password) {
  console.log('Usage: npm run set-login -- "<staff name>" <email or phone> <password>');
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
console.log(`${u.name} can now sign in to the dashboard (/dashboard) as ${login}. They will be asked to choose their own password.`);
