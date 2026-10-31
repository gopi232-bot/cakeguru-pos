-- Purchasing: supplier master, purchase orders with owner approval, goods receipts (supplier bills), purchase returns and supplier payments.
CREATE TABLE suppliers(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,gstin text,phone text,active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES staff(id),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX supplier_name ON suppliers(lower(name));
CREATE TABLE purchase_orders(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),number text NOT NULL UNIQUE,outlet_id uuid NOT NULL REFERENCES outlets(id),supplier_id uuid NOT NULL REFERENCES suppliers(id),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected','partial','received','closed','cancelled')),
  expected_on date,note text,net_cents bigint NOT NULL,tax_cents bigint NOT NULL,total_cents bigint NOT NULL,
  created_by uuid NOT NULL REFERENCES staff(id),decided_by uuid REFERENCES staff(id),decided_at timestamptz,decision_reason text,
  closed_by uuid REFERENCES staff(id),closed_at timestamptz,close_reason text,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE purchase_order_lines(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),po_id uuid NOT NULL REFERENCES purchase_orders(id),product_id uuid NOT NULL REFERENCES products(id),
  qty_milli bigint NOT NULL CHECK(qty_milli>0),rate_cents bigint NOT NULL CHECK(rate_cents>=0),tax_bps integer NOT NULL CHECK(tax_bps BETWEEN 0 AND 10000),
  received_milli bigint NOT NULL DEFAULT 0 CHECK(received_milli>=0 AND received_milli<=qty_milli),UNIQUE(po_id,product_id)
);
CREATE TABLE purchase_bills(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),number text NOT NULL UNIQUE,po_id uuid NOT NULL REFERENCES purchase_orders(id),outlet_id uuid NOT NULL REFERENCES outlets(id),
  supplier_id uuid NOT NULL REFERENCES suppliers(id),supplier_invoice text NOT NULL,supplier_invoice_date date NOT NULL,
  net_cents bigint NOT NULL,tax_cents bigint NOT NULL,total_cents bigint NOT NULL CHECK(total_cents>=0),
  created_by uuid NOT NULL REFERENCES staff(id),created_at timestamptz NOT NULL DEFAULT now()
);
-- The same supplier bill can be entered only once.
CREATE UNIQUE INDEX purchase_bill_supplier_invoice ON purchase_bills(supplier_id,lower(supplier_invoice));
CREATE TABLE purchase_bill_lines(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bill_id uuid NOT NULL REFERENCES purchase_bills(id),po_line_id uuid NOT NULL REFERENCES purchase_order_lines(id),
  product_id uuid NOT NULL REFERENCES products(id),qty_milli bigint NOT NULL CHECK(qty_milli>0),rate_cents bigint NOT NULL CHECK(rate_cents>=0),
  tax_bps integer NOT NULL,net_cents bigint NOT NULL,tax_cents bigint NOT NULL,total_cents bigint NOT NULL,expires_on date NOT NULL,
  returned_milli bigint NOT NULL DEFAULT 0 CHECK(returned_milli>=0 AND returned_milli<=qty_milli)
);
CREATE TABLE purchase_returns(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),number text NOT NULL UNIQUE,bill_id uuid NOT NULL REFERENCES purchase_bills(id),outlet_id uuid NOT NULL REFERENCES outlets(id),
  supplier_id uuid NOT NULL REFERENCES suppliers(id),reason text NOT NULL,net_cents bigint NOT NULL,tax_cents bigint NOT NULL,total_cents bigint NOT NULL,
  created_by uuid NOT NULL REFERENCES staff(id),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE purchase_return_lines(
  return_id uuid NOT NULL REFERENCES purchase_returns(id),bill_line_id uuid NOT NULL REFERENCES purchase_bill_lines(id),qty_milli bigint NOT NULL CHECK(qty_milli>0),
  net_cents bigint NOT NULL,tax_cents bigint NOT NULL,total_cents bigint NOT NULL,PRIMARY KEY(return_id,bill_line_id)
);
CREATE TABLE supplier_payments(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),number text NOT NULL UNIQUE,outlet_id uuid NOT NULL REFERENCES outlets(id),supplier_id uuid NOT NULL REFERENCES suppliers(id),
  amount_cents bigint NOT NULL CHECK(amount_cents>0),method text NOT NULL CHECK(method IN ('cash','upi','bank','cheque')),reference text NOT NULL,
  created_by uuid NOT NULL REFERENCES staff(id),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchase_orders_outlet ON purchase_orders(outlet_id,created_at DESC);
CREATE INDEX purchase_bills_outlet ON purchase_bills(outlet_id,supplier_id);
CREATE INDEX supplier_payments_outlet ON supplier_payments(outlet_id,supplier_id);
INSERT INTO schema_migrations(version) VALUES(16);
