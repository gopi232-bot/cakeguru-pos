ALTER TABLE orders ADD COLUMN arrived_at timestamptz;
ALTER TABLE orders ADD COLUMN arrived_by uuid REFERENCES staff(id);
ALTER TABLE staff ADD COLUMN password_changed_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE refunds ADD COLUMN method text NOT NULL DEFAULT 'unspecified' CHECK(method IN ('cash','upi','card','bank','unspecified'));
CREATE TABLE business_days(
  outlet_id uuid NOT NULL REFERENCES outlets(id), day date NOT NULL,
  opening_cents bigint NOT NULL DEFAULT 0 CHECK(opening_cents>=0),
  state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','submitted','closed')),
  counted_cents bigint CHECK(counted_cents>=0), snapshot jsonb,
  submitted_by uuid REFERENCES staff(id), submitted_at timestamptz,
  approved_by uuid REFERENCES staff(id), approved_at timestamptz, reason text,
  revision integer NOT NULL DEFAULT 1, PRIMARY KEY(outlet_id,day)
);
CREATE TABLE privacy_incidents(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), outlet_id uuid REFERENCES outlets(id),
  summary text NOT NULL, detected_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'investigating' CHECK(state IN ('investigating','contained','resolved')),
  opened_by uuid NOT NULL REFERENCES staff(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE privacy_incident_events(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, incident_id uuid NOT NULL REFERENCES privacy_incidents(id),
  action text NOT NULL CHECK(action IN ('assessment','containment','board_notification','customer_notification','resolution')),
  evidence text NOT NULL, actor_id uuid NOT NULL REFERENCES staff(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX receipts_reporting ON receipts(created_at,order_id);
CREATE INDEX refunds_reporting ON refunds(created_at,order_id);
CREATE INDEX orders_outlet_created ON orders(outlet_id,created_at);
INSERT INTO schema_migrations(version) VALUES(5);
