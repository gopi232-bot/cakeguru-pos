import { createHmac,randomBytes,createCipheriv,createDecipheriv,timingSafeEqual } from 'node:crypto';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { digest,passwordMatches,requireValue as need } from './security.js';
import { audit } from './service.js';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes){let bits=0,value=0,out='';for(const b of bytes){value=(value<<8)|b;bits+=8;while(bits>=5){out+=alphabet[(value>>>(bits-5))&31];bits-=5;}}if(bits)out+=alphabet[(value<<(5-bits))&31];return out;}
function unbase32(secret){let value=0,bits=0;const bytes=[];for(const ch of secret){const n=alphabet.indexOf(ch);need(n>=0,'Invalid authenticator secret');value=(value<<5)|n;bits+=5;if(bits>=8){bytes.push((value>>>(bits-8))&255);bits-=8;}}return Buffer.from(bytes);}
export function totp(secret,step){const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step));const hash=createHmac('sha1',unbase32(secret)).update(counter).digest(),offset=hash[19]&15;return String((hash.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');}
export function matchingStep(secret,code,now=Date.now(),last=-1){if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;const step=Math.floor(now/30000);for(const candidate of [step,step-1,step+1])if(candidate>Number(last??-1)&&timingSafeEqual(Buffer.from(totp(secret,candidate)),Buffer.from(code)))return candidate;return null;}
export function localMfaKey(){
  if(process.env.MFA_ENCRYPTION_KEY){const key=Buffer.from(process.env.MFA_ENCRYPTION_KEY,'base64');need(key.length===32,'MFA_ENCRYPTION_KEY must encode 32 random bytes');return key;}
  need(process.env.NODE_ENV!=='production','Production requires an independent MFA_ENCRYPTION_KEY');
  const folder=new URL('../../data/',import.meta.url),path=new URL('next-mfa.key',folder);mkdirSync(folder,{recursive:true});
  try{writeFileSync(path,randomBytes(32),{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}
  const key=readFileSync(path);need(key.length===32,'Invalid local MFA key');return key;
}
function seal(secret,key){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),body=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');}
function open(value,key){const bytes=Buffer.from(value,'base64'),cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');}
export async function verifyMfa(c,user,code,key){
  if(!user.totp_secret)return true;
  const step=matchingStep(open(user.totp_secret,key),code,Date.now(),user.totp_last_step);
  if(step!==null){await c.query('UPDATE staff SET totp_last_step=$2 WHERE id=$1',[user.id,step]);return true;}
  if(typeof code==='string'&&/^[a-f0-9]{32}$/.test(code))return !!(await c.query('UPDATE recovery_codes SET used_at=clock_timestamp() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING code_hash',[user.id,digest(code)])).rowCount;
  return false;
}
export async function manageMfa(c,user,b,rid,key){
  const member=(await c.query('SELECT * FROM staff WHERE id=$1 FOR UPDATE',[user.id])).rows[0];
  need(member?.active,'Account is inactive',403);
  need(await passwordMatches(b.currentPassword,member.password_hash),'Current password is incorrect',403);
  if(b.action==='start'){
    need(!member.totp_secret,'Authenticator already enabled; disable it before replacing it',409);
    const secret=base32(randomBytes(20));await c.query('UPDATE staff SET totp_pending=$2 WHERE id=$1',[user.id,seal(secret,key)]);
    await audit(c,user,null,'staff.mfa_enrollment_started',user.id,{},rid);
    return {secret,uri:`otpauth://totp/${encodeURIComponent('Cake Guru:'+member.login)}?secret=${secret}&issuer=Cake%20Guru&algorithm=SHA1&digits=6&period=30`};
  }
  if(b.action==='confirm'){
    need(member.totp_pending&&!member.totp_secret,'Start authenticator setup first',409);
    const step=matchingStep(open(member.totp_pending,key),b.code);need(step!==null,'Invalid authenticator code',403);
    const recoveryCodes=Array.from({length:10},()=>randomBytes(16).toString('hex'));
    await c.query('DELETE FROM recovery_codes WHERE user_id=$1',[user.id]);for(const code of recoveryCodes)await c.query('INSERT INTO recovery_codes(user_id,code_hash) VALUES($1,$2)',[user.id,digest(code)]);
    await c.query('UPDATE staff SET totp_secret=totp_pending,totp_pending=NULL,totp_last_step=$2 WHERE id=$1',[user.id,step]);
    await c.query('DELETE FROM sessions WHERE user_id=$1',[user.id]);await audit(c,user,null,'staff.mfa_enabled',user.id,{},rid);
    return {enabled:true,recoveryCodes,signInRequired:true};
  }
  need(b.action==='disable','Unknown authenticator action');need(member.totp_secret,'Authenticator is not enabled',409);need(await verifyMfa(c,member,b.code,key),'Invalid authenticator or recovery code',403);
  await c.query('UPDATE staff SET totp_secret=NULL,totp_pending=NULL,totp_last_step=NULL WHERE id=$1',[user.id]);await c.query('DELETE FROM recovery_codes WHERE user_id=$1',[user.id]);await c.query('DELETE FROM sessions WHERE user_id=$1',[user.id]);
  await audit(c,user,null,'staff.mfa_disabled',user.id,{},rid);return {enabled:false,signInRequired:true};
}
