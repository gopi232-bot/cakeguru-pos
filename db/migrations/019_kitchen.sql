-- Live-kitchen sections: a sale's made-to-order items print one KOT per section, matched by menu category.
CREATE TABLE kitchen_sections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE CHECK(length(trim(name))>0), categories text[] NOT NULL CHECK(cardinality(categories)>0), active boolean NOT NULL DEFAULT true, sort integer NOT NULL DEFAULT 0, created_by uuid NOT NULL REFERENCES staff(id), created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO schema_migrations(version) VALUES(19);
