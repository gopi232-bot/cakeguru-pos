CREATE TABLE payment_intents(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),order_id uuid NOT NULL REFERENCES orders(id),requested_by uuid NOT NULL REFERENCES staff(id),
  amount_cents bigint NOT NULL CHECK(amount_cents>=100),state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','creating','ready','captured','collected','review','unknown')),
  provider_order_id text UNIQUE,provider_payment_id text UNIQUE,method text,receipt_id uuid UNIQUE REFERENCES receipts(id),
  last_error text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX active_payment_intent ON payment_intents(order_id) WHERE state IN ('pending','creating','ready','captured','unknown','review');
CREATE TABLE provider_inbox(
  event_id text PRIMARY KEY,body_hash text NOT NULL,event_type text NOT NULL,payment_id text,provider_order_id text,amount_cents bigint,currency text,status text,method text,
  refunded_cents bigint,state text NOT NULL DEFAULT 'unmatched' CHECK(state IN ('unmatched','applied','ignored','review')),created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO schema_migrations(version) VALUES(12);
