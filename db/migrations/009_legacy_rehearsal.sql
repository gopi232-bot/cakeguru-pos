CREATE TABLE legacy_imports(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),fingerprint text NOT NULL UNIQUE,source_counts jsonb NOT NULL,reconciliation jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE legacy_mappings(import_id uuid NOT NULL REFERENCES legacy_imports(id),kind text NOT NULL CHECK(kind IN ('outlet','product')),source_id bigint NOT NULL,target_id uuid NOT NULL,PRIMARY KEY(import_id,kind,source_id));
CREATE TABLE legacy_financial_archive(import_id uuid NOT NULL REFERENCES legacy_imports(id),kind text NOT NULL CHECK(kind IN ('order','payment')),source_id bigint NOT NULL,outlet_source_id bigint,payload jsonb NOT NULL,PRIMARY KEY(import_id,kind,source_id));
INSERT INTO schema_migrations(version) VALUES(9);
