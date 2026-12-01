// npm run first-owner -- "<name>" <email or phone> <password>
// For a new server with no screen (R122): creates the first owner, only while the installation has no staff.
// The password is temporary. The owner chooses their own at the first dashboard sign-in, then sets a PIN under Staff.
import { db, normLogin, setPassword, tx } from '../server/db.js';

const [name, loginArg, password] = process.argv.slice(2);
const stop = message => { console.log(message); process.exit(1); };
if (!name?.trim() || !loginArg || !password) stop('Usage: npm run first-owner -- "<name>" <email or phone> <password>');
if (db.prepare('SELECT 1 FROM users').get()) stop('This installation already has staff. Use the Staff screen, or npm run set-login.');
const login = normLogin(loginArg);
if (!login) stop('Use an email address or a 10-digit mobile number.');
try {
  tx(() => {
    const id = Number(db.prepare("INSERT INTO users (name, roles) VALUES (?, 'admin')").run(name.trim().slice(0, 60)).lastInsertRowid);
    setPassword(id, password);
    db.prepare('UPDATE users SET login = ?, must_change_password = 1 WHERE id = ?').run(login, id);
  });
} catch (e) { stop(e.message); }
console.log(`${name.trim()} can now sign in to the dashboard (/dashboard). Enter the bakery's name under Settings.`);
