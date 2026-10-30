ALTER TABLE orders ADD COLUMN customer_phone text;
ALTER TABLE outbox ADD COLUMN provider_message_id text UNIQUE;
ALTER TABLE outbox DROP CONSTRAINT outbox_state_check;
ALTER TABLE outbox ADD CHECK(state IN ('pending','leased','simulated','failed','suppressed','dispatching','provider_accepted','delivered','unknown'));
CREATE TABLE message_status_events(message_id text NOT NULL,status text NOT NULL,event_timestamp bigint NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(message_id,status,event_timestamp));
INSERT INTO schema_migrations(version) VALUES(14);
