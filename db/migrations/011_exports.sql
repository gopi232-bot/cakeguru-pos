CREATE TABLE report_exports(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),outlet_id uuid NOT NULL REFERENCES outlets(id),requested_by uuid NOT NULL REFERENCES staff(id),
  from_day date NOT NULL,to_day date NOT NULL,state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready','failed')),
  csv text,error text,created_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz,CHECK(to_day>=from_day)
);
CREATE INDEX pending_exports ON report_exports(created_at) WHERE state='pending';
INSERT INTO schema_migrations(version) VALUES(11);
