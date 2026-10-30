ALTER TABLE orders ADD COLUMN fulfilled_at timestamptz;
ALTER TABLE orders ADD COLUMN fulfilled_by uuid REFERENCES staff(id);
CREATE INDEX open_cake_work ON orders(kitchen_id,preparation_date,delivery_date) WHERE kind='cake' AND state IN ('confirmed','issued');
INSERT INTO schema_migrations(version) VALUES(3);
