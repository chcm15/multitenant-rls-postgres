-- Tables of the demo. Every row carries the tenant it belongs to.
-- The migration runner executes this file as rls_owner, so rls_owner owns
-- every object created here.

CREATE TABLE tenants (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug       text NOT NULL UNIQUE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- tenant_id defaults to the tenant of the current transaction, so the
-- application never has to send it. NULLIF turns the empty string into NULL
-- (see 002_rls.sql), and NOT NULL then rejects the row.
CREATE TABLE projects (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL
             DEFAULT NULLIF(current_setting('app.tenant_id', true), '')::uuid
             REFERENCES tenants (id),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Target of the composite foreign key in tasks.
  UNIQUE (tenant_id, id)
);

CREATE TABLE tasks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL
             DEFAULT NULLIF(current_setting('app.tenant_id', true), '')::uuid
             REFERENCES tenants (id),
  project_id uuid NOT NULL,
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  done       boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Foreign key checks run without RLS. A plain key on project_id would accept
  -- a project of another tenant. The composite key ties the task to a project
  -- of the same tenant.
  FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX tasks_tenant_project_idx ON tasks (tenant_id, project_id);
