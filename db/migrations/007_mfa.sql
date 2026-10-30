ALTER TABLE staff ADD COLUMN totp_secret text;
ALTER TABLE staff ADD COLUMN totp_pending text;
ALTER TABLE staff ADD COLUMN totp_last_step bigint;
CREATE TABLE recovery_codes(user_id uuid NOT NULL REFERENCES staff(id),code_hash text NOT NULL,used_at timestamptz,PRIMARY KEY(user_id,code_hash));
INSERT INTO schema_migrations(version) VALUES(7);
