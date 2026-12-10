-- Row-Level Security.
--
-- The tenant comes from the setting app.tenant_id, which the application sets
-- with set_config(..., true): it lives only until the end of the transaction.
-- current_setting(..., true) returns NULL when the setting was never defined
-- in the session and '' after a transaction that defined it has ended.
-- NULLIF maps both to NULL, and "tenant_id = NULL" matches no row: without a
-- tenant, reads return nothing and writes fail the WITH CHECK.
--
-- FORCE makes the policies apply to the table owner too. Superusers and roles
-- with BYPASSRLS still skip them, so the application uses rls_app, which has
-- neither.

ALTER TABLE tenants  ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants  FORCE ROW LEVEL SECURITY;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;
ALTER TABLE tasks    ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks    FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON tenants
  USING      (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_isolation ON projects
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tenant_isolation ON tasks
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Privileges of the application role: data access only.
-- No TRUNCATE, because TRUNCATE does not go through policies.
-- A tenant may rename itself but cannot create or delete tenants.
GRANT SELECT, UPDATE (name) ON tenants TO rls_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON projects, tasks TO rls_app;
