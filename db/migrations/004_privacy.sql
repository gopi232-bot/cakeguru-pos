CREATE TABLE privacy_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), version text NOT NULL UNIQUE,
  language text NOT NULL, title text NOT NULL, body text NOT NULL,
  contact text NOT NULL, categories jsonb NOT NULL, purposes jsonb NOT NULL,
  approved_by uuid NOT NULL REFERENCES staff(id), published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE consent_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id),
  purpose text NOT NULL CHECK(purpose IN ('order_updates','marketing')),
  action text NOT NULL CHECK(action IN ('granted','withdrawn')),
  notice_id uuid REFERENCES privacy_notices(id), actor_id uuid REFERENCES staff(id),
  channel text NOT NULL CHECK(channel IN ('counter','public_link','privacy_officer')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), request_id uuid NOT NULL
);
CREATE INDEX consent_latest ON consent_events(order_id,purpose,id DESC);
CREATE TABLE withdrawal_links (
  token_hash text PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id),
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE privacy_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid REFERENCES orders(id),
  kind text NOT NULL CHECK(kind IN ('access','correction','erasure','grievance','nomination')),
  state text NOT NULL DEFAULT 'received' CHECK(state IN ('received','verified','on_hold','completed','rejected')),
  summary text NOT NULL, opened_by uuid NOT NULL REFERENCES staff(id),
  verified_by uuid REFERENCES staff(id), verification_method text,
  due_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
  resolution text, resolved_by uuid REFERENCES staff(id), resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE retention_policies (
  record_class text PRIMARY KEY CHECK(record_class IN ('order','notification','command_cache','security')),
  minimum_days integer NOT NULL CHECK(minimum_days>=365), purpose text NOT NULL,
  approved_by uuid NOT NULL REFERENCES staff(id), approved_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE privacy_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id),
  reason text NOT NULL, expires_at timestamptz NOT NULL, approved_by uuid NOT NULL REFERENCES staff(id),
  released_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE privacy_tombstones (
  order_id uuid PRIMARY KEY, erased_at timestamptz NOT NULL DEFAULT now(), request_id uuid NOT NULL,
  scope text NOT NULL, financial_records_retained boolean NOT NULL
);
ALTER TABLE role_grants DROP CONSTRAINT role_grants_role_check;
ALTER TABLE role_grants ADD CHECK(role IN ('biller','cashier','supervisor','production','icing','finance','privacy'));
ALTER TABLE outbox DROP CONSTRAINT outbox_state_check;
ALTER TABLE outbox ADD CHECK(state IN ('pending','leased','simulated','failed','suppressed'));
INSERT INTO schema_migrations(version) VALUES(4);
