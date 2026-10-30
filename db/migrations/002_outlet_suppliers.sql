ALTER TABLE outlets ADD COLUMN supplied_by uuid REFERENCES outlets(id);
INSERT INTO schema_migrations(version) VALUES(2);
