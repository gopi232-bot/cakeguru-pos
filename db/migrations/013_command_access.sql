ALTER TABLE command_results ADD COLUMN access_fingerprint text;
INSERT INTO schema_migrations(version) VALUES(13);
