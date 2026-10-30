ALTER TABLE products ADD COLUMN price_includes_tax boolean NOT NULL DEFAULT false;
ALTER TABLE order_lines ADD COLUMN price_includes_tax boolean NOT NULL DEFAULT false;
INSERT INTO schema_migrations(version) VALUES(10);
