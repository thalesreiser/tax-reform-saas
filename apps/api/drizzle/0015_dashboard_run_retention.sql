-- Hand-written (PNL run retention): the refresh job (trs_job) purges its office's refresh runs older
-- than 90 days that no mart row references (pipelines/painel/pipeline/retencao.py). Row-level
-- security still limits the delete to the office bound in app.office_id, and the marts' foreign keys
-- refuse deleting a run that is still referenced.
GRANT DELETE ON "dashboard_refresh_runs" TO trs_job;
