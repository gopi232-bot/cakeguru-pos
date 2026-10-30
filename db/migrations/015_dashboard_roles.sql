ALTER TABLE role_grants DROP CONSTRAINT role_grants_role_check;
ALTER TABLE role_grants ADD CHECK(role IN ('biller','cashier','supervisor','production','icing','finance','privacy','purchase_manager','production_manager'));
CREATE TABLE dashboard_identity_links(
  workflow_user_id uuid PRIMARY KEY REFERENCES staff(id),legacy_user_id bigint NOT NULL,
  source_identity text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO schema_migrations(version) VALUES(15);
