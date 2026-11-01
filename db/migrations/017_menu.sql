-- HO menu (products) with per-outlet availability and price overrides; links to the original app's records for the H2 import.
ALTER TABLE products ADD COLUMN code text;
ALTER TABLE products ADD COLUMN category text;
ALTER TABLE products ADD COLUMN hsn text;
ALTER TABLE products ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE products ADD COLUMN legacy_id bigint;
CREATE UNIQUE INDEX product_code ON products(lower(code)) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX product_legacy ON products(legacy_id) WHERE legacy_id IS NOT NULL;
ALTER TABLE outlets ADD COLUMN legacy_id bigint UNIQUE;
-- No row: sold at the HO price. A row either hides the item at that outlet or sets the outlet's own price.
CREATE TABLE outlet_menu(
  outlet_id uuid NOT NULL REFERENCES outlets(id),product_id uuid NOT NULL REFERENCES products(id),
  available boolean NOT NULL DEFAULT true,rate_cents bigint CHECK(rate_cents>=0),
  updated_by uuid NOT NULL REFERENCES staff(id),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(outlet_id,product_id)
);
INSERT INTO schema_migrations(version) VALUES(17);
