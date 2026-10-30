CREATE TABLE stock_lots(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),outlet_id uuid NOT NULL REFERENCES outlets(id),product_id uuid NOT NULL REFERENCES products(id),
  batch_id uuid REFERENCES production_batches(id),expires_on date,source_key text NOT NULL UNIQUE,
  qty_milli bigint NOT NULL CHECK(qty_milli>=0),reserved_milli bigint NOT NULL DEFAULT 0 CHECK(reserved_milli>=0 AND reserved_milli<=qty_milli),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lot_pick ON stock_lots(outlet_id,product_id,expires_on,created_at) WHERE qty_milli>0;
CREATE TABLE line_lots(line_id uuid NOT NULL REFERENCES order_lines(id),lot_id uuid NOT NULL REFERENCES stock_lots(id),qty_milli bigint NOT NULL CHECK(qty_milli>0),PRIMARY KEY(line_id,lot_id));
CREATE TABLE transfer_lots(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),transfer_id uuid NOT NULL REFERENCES transfers(id),batch_id uuid REFERENCES production_batches(id),expires_on date,
  qty_milli bigint NOT NULL CHECK(qty_milli>0),received_milli bigint NOT NULL DEFAULT 0 CHECK(received_milli>=0 AND received_milli<=qty_milli)
);
ALTER TABLE transfers ADD COLUMN group_id uuid;
ALTER TABLE transfers ADD COLUMN lost_milli bigint NOT NULL DEFAULT 0 CHECK(lost_milli>=0);
ALTER TABLE transfers ADD CHECK(received_milli+lost_milli<=sent_milli);
CREATE TABLE transfer_discrepancies(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),transfer_id uuid NOT NULL UNIQUE REFERENCES transfers(id),qty_milli bigint NOT NULL CHECK(qty_milli>0),
  reason text NOT NULL,reported_by uuid NOT NULL REFERENCES staff(id),approved_by uuid REFERENCES staff(id),approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Historical product balances have no reliable batch provenance: label them explicitly.
INSERT INTO stock_lots(outlet_id,product_id,source_key,qty_milli,reserved_milli)
SELECT outlet_id,product_id,'opening:'||outlet_id||':'||product_id,qty_milli,reserved_milli FROM stock_balances WHERE qty_milli>0;
INSERT INTO line_lots(line_id,lot_id,qty_milli)
SELECT l.id,s.id,l.stock_milli FROM order_lines l JOIN orders o ON o.id=l.order_id
JOIN stock_lots s ON s.outlet_id=o.outlet_id AND s.product_id=l.product_id WHERE l.stock_milli>0;
INSERT INTO transfer_lots(transfer_id,batch_id,expires_on,qty_milli,received_milli)
SELECT t.id,t.batch_id,b.expires_on,t.sent_milli,t.received_milli FROM transfers t LEFT JOIN production_batches b ON b.id=t.batch_id;
INSERT INTO schema_migrations(version) VALUES(6);
