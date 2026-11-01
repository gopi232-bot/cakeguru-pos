-- Cake order form: flavours (priced per kg, each with its own eggless rate) and add-ons (fixed, per kg of cake, or priced
-- when ordered) are products with a cake role. Design album pictures, the customer's photos and voice notes are stored media.
ALTER TABLE products ADD COLUMN cake_role text CHECK(cake_role IN ('flavour','addon')), ADD COLUMN eggless_rate_cents integer CHECK(eggless_rate_cents>=0), ADD COLUMN addon_charge text CHECK(addon_charge IN ('fixed','per_kg','at_order'));
ALTER TABLE order_lines ADD COLUMN cake_part text CHECK(cake_part IN ('flavour','addon','addon_per_kg')), ADD COLUMN eggless boolean NOT NULL DEFAULT false;
CREATE TABLE cake_media(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL CHECK(kind IN ('design','photo','voice')), mime text NOT NULL, bytes bytea NOT NULL, size integer NOT NULL CHECK(size>0), created_by uuid NOT NULL REFERENCES staff(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE cake_designs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK(length(trim(name))>0), category text NOT NULL DEFAULT '', media_id uuid NOT NULL REFERENCES cake_media(id), active boolean NOT NULL DEFAULT true, sort integer NOT NULL DEFAULT 0, created_by uuid NOT NULL REFERENCES staff(id), created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO schema_migrations(version) VALUES(20);
