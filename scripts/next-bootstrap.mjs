import { createDatabase } from '../server/next/database.js';
import { passwordHash } from '../server/next/security.js';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
const db=createDatabase();
try {
  const login=process.env.OWNER_LOGIN||'owner';
  const password=process.env.OWNER_PASSWORD||randomBytes(24).toString('base64url');
  const hash=await passwordHash(password);
  await db.transaction(async c=>{
    await c.query("SELECT pg_advisory_xact_lock(hashtext('cakeguru-owner-bootstrap'))");
    if((await c.query('SELECT count(*) FROM staff')).rows[0].count!=='0') throw new Error('Bootstrap refused: staff already exists');
    await c.query('INSERT INTO staff(login,name,password_hash,is_admin) VALUES($1,$2,$3,true)',[login,'HO owner',hash]);
  });
  if(!process.env.OWNER_PASSWORD) {
    await mkdir(new URL('../data/',import.meta.url),{recursive:true});
    await writeFile(new URL('../data/next-owner-login.txt',import.meta.url),`Local workflow sign-in\nURL: http://127.0.0.1:3100\nLogin: ${login}\nPassword: ${password}\n`,{flag:'wx',mode:0o600});
    console.log('Generated owner credentials stored in ignored data/next-owner-login.txt');
  } else console.log('Owner created using supplied environment credentials');
} finally { await db.close(); }
