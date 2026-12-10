-- A view normally reads its tables with the privileges of the view owner.
-- If the owner is a superuser, or owns the tables without FORCE, the view
-- returns rows of every tenant. security_invoker makes the view apply
-- privileges and policies of the role that queries it.

CREATE VIEW project_summaries WITH (security_invoker = true) AS
SELECT
  p.id,
  p.tenant_id,
  p.name,
  count(t.id)::int                       AS task_count,
  count(t.id) FILTER (WHERE t.done)::int AS done_count
FROM projects p
LEFT JOIN tasks t ON t.tenant_id = p.tenant_id AND t.project_id = p.id
GROUP BY p.id;

GRANT SELECT ON project_summaries TO rls_app;
