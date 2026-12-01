-- Hand-written (PNL-02.3): the daily refresh job runs as trs_job, which row-level security scopes to
-- one office at a time, so it cannot list the offices to visit. This function returns only the ids
-- of offices with the dashboard in use (at least one client mapping), nothing else. It is
-- SECURITY DEFINER (owned by the migration role, which bypasses row-level security), has an empty
-- search_path and is executable by trs_job only. Each office is then processed with
-- app.office_id bound, so every other read and write stays under row-level security.
CREATE FUNCTION public.dashboard_job_office_ids() RETURNS SETOF uuid
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
  AS $$
SELECT DISTINCT m.office_id FROM public.dashboard_client_mappings AS m ORDER BY m.office_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dashboard_job_office_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.dashboard_job_office_ids() TO trs_job;
