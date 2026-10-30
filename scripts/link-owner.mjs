// npm run link-owner -- <original admin id>
// Links the workflow "owner" login to one original dashboard admin, when there is more than one admin to choose from.
// Recorded in dashboard_identity_links and the audit log; it never changes either account.
import { randomUUID } from 'node:crypto';
import { createDatabase } from '../server/next/database.js';
import { db as legacyDb } from '../server/db.js';

const legacyId = Number(process.argv[2]);
const admins = legacyDb.prepare('SELECT id, name, roles FROM users WHERE active = 1').all().filter(u => String(u.roles).split(',').includes('admin'));
if (!legacyId) {
  console.log('Usage: npm run link-owner -- <original admin id>\nActive original admins:');
  for (const a of admins) console.log(`  ${a.id}  ${a.name}`);
  process.exit(1);
}
const target = admins.find(a => a.id === legacyId);
if (!target) { console.log(`No active original admin with id ${legacyId}.`); process.exit(1); }
const identity = legacyDb.prepare("SELECT value FROM settings WHERE key = 'dashboard_integration_identity'").get()?.value;
if (!identity) { console.log('Start the integrated dashboard once first (it records the original database identity).'); process.exit(1); }

const db = createDatabase();
try {
  const owner = (await db.pool.query("SELECT id FROM staff WHERE login = 'owner' AND is_admin AND active")).rows[0];
  if (!owner) throw new Error('No active workflow owner account');
  await db.transaction(async c => {
    const before = (await c.query('SELECT legacy_user_id FROM dashboard_identity_links WHERE workflow_user_id = $1', [owner.id])).rows[0];
    await c.query(`INSERT INTO dashboard_identity_links (workflow_user_id, legacy_user_id, source_identity) VALUES ($1, $2, $3)
      ON CONFLICT (workflow_user_id) DO UPDATE SET legacy_user_id = EXCLUDED.legacy_user_id, source_identity = EXCLUDED.source_identity, created_at = now()`, [owner.id, target.id, identity]);
    await c.query("INSERT INTO audit_events (actor_id, action, object_id, data, request_id) VALUES ($1, 'dashboard.owner_linked', $2, $3, $4)",
      [owner.id, String(target.id), JSON.stringify({ sourceIdentity: identity, previousLegacyUserId: before?.legacy_user_id ?? null, via: 'link-owner script' }), randomUUID()]);
  });
  console.log(`Workflow login "owner" now opens the original dashboard as ${target.name} (id ${target.id}).`);
} finally { await db.close(); legacyDb.close(); }
