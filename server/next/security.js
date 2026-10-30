import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
export const digest = value => createHash('sha256').update(value).digest('hex');
export async function passwordHash(value) {
  if (typeof value!=='string' || value.length<12 || value.length>128) throw new DomainError(422,'Password must contain 12–128 characters');
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await derive(value,salt,64)).toString('hex')}`;
}
export async function passwordMatches(value, stored) {
  if (typeof value!=='string' || value.length>128) return false;
  const [salt, hex] = stored.split(':');
  const hash = await derive(value,salt,64);
  const expected = Buffer.from(hex,'hex');
  return expected.length===hash.length && timingSafeEqual(expected,hash);
}
export class DomainError extends Error {
  constructor(status,message) { super(message); this.status=status; }
}
export const requireValue = (value,message,status=422) => { if (!value) throw new DomainError(status,message); };
export const whole = (value,label,{min=0,max=1_000_000_000}={}) => {
  requireValue(Number.isSafeInteger(value)&&value>=min&&value<=max,`${label} must be an integer between ${min} and ${max}`); return value;
};
export const identifier = value => { requireValue(typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),'Invalid identifier'); return value; };
export const text = (value,label,max=200) => { requireValue(typeof value==='string'&&value.trim().length>0&&value.length<=max,`${label} is required (maximum ${max} characters)`); return value.trim(); };
export async function authorize(client, user, outlet, role) {
  requireValue(user && user.active,'Please sign in',401);
  // Database locks coordinate collection with role revocation and staff edits.
  const current = (await client.query('SELECT active,is_admin FROM staff WHERE id=$1 FOR SHARE',[user.id])).rows[0];
  requireValue(current?.active,'Account is inactive',403);
  if (role==='admin') { requireValue(current.is_admin,'Admin only',403); return null; }
  requireValue(!current.is_admin,'Admins cannot operate POS or finance workflows',403);
  const acceptedRoles=role==='production'?['production','production_manager']:role==='supervisor'?['supervisor','production_manager']:[role];
  const grant = (await client.query(`SELECT id FROM role_grants WHERE user_id=$1 AND outlet_id=$2 AND role=ANY($3::text[])
    AND revoked_at IS NULL AND starts_at<=clock_timestamp() AND (ends_at IS NULL OR ends_at>clock_timestamp())
    ORDER BY ends_at DESC NULLS FIRST,id LIMIT 1 FOR SHARE`,[user.id,identifier(outlet),acceptedRoles])).rows[0];
  requireValue(grant,`Active ${role} access required for this outlet`,403);
  return grant.id;
}
