ALTER TABLE products ADD COLUMN is_ingredient boolean NOT NULL DEFAULT false;
CREATE TABLE recipes(product_id uuid PRIMARY KEY REFERENCES products(id),components jsonb NOT NULL,version integer NOT NULL DEFAULT 1,updated_by uuid NOT NULL REFERENCES staff(id),updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE production_batches ADD COLUMN recipe_snapshot jsonb;
CREATE TABLE ingredient_receipts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),outlet_id uuid NOT NULL REFERENCES outlets(id),product_id uuid NOT NULL REFERENCES products(id),qty_milli bigint NOT NULL CHECK(qty_milli>0),expires_on date NOT NULL,supplier_reference text NOT NULL,created_by uuid NOT NULL REFERENCES staff(id),created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO schema_migrations(version) VALUES(8);
