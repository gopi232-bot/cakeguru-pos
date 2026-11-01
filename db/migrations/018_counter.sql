-- Counter work: customer mobile on orders, held bills, and the day-end physical stock count.
ALTER TABLE orders ADD COLUMN customer_mobile text CHECK(customer_mobile IS NULL OR customer_mobile ~ '^[6-9][0-9]{9}$');
CREATE INDEX orders_mobile ON orders(outlet_id,customer_mobile) WHERE customer_mobile IS NOT NULL;
-- A held bill has no number, payment or stock reservation; its contents are cleared once it is completed or deleted.
CREATE TABLE held_bills(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), outlet_id uuid NOT NULL REFERENCES outlets(id),
  kind text NOT NULL CHECK(kind IN ('sale','cake')), label text NOT NULL, payload jsonb NOT NULL,
  held_by uuid NOT NULL REFERENCES staff(id), held_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz, closed_by uuid REFERENCES staff(id), outcome text CHECK(outcome IN ('completed','deleted')), reason text
);
CREATE INDEX held_open ON held_bills(outlet_id,held_at) WHERE closed_at IS NULL;
CREATE TABLE stock_counts(
  outlet_id uuid NOT NULL REFERENCES outlets(id), day date NOT NULL, product_id uuid NOT NULL REFERENCES products(id),
  system_milli bigint NOT NULL, counted_milli bigint NOT NULL CHECK(counted_milli>=0),
  counted_by uuid NOT NULL REFERENCES staff(id), counted_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(outlet_id,day,product_id)
);
ALTER TABLE business_days ADD COLUMN stock_counted_at timestamptz;
ALTER TABLE business_days ADD COLUMN stock_counted_by uuid REFERENCES staff(id);
INSERT INTO schema_migrations(version) VALUES(18);
