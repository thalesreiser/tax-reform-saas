CREATE TABLE "conta_azul_connections" (
	"office_id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"connected_by" uuid,
	"connected_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dashboard_category_totals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"refresh_run_id" uuid NOT NULL,
	"dt_inicio_mes" date NOT NULL,
	"tp_lancamento" text NOT NULL,
	"nm_categoria" text NOT NULL,
	"vl_total" numeric(15, 2) NOT NULL,
	"nr_posicao" integer NOT NULL,
	CONSTRAINT "dashboard_category_totals_key" UNIQUE("client_id","dt_inicio_mes","tp_lancamento","nm_categoria"),
	CONSTRAINT "dashboard_category_totals_type_check" CHECK ("dashboard_category_totals"."tp_lancamento" in ('RECEITA', 'DESPESA'))
);
--> statement-breakpoint
CREATE TABLE "dashboard_client_mappings" (
	"client_id" uuid PRIMARY KEY NOT NULL,
	"office_id" uuid NOT NULL,
	"config" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dashboard_daily_cash_flow" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"refresh_run_id" uuid NOT NULL,
	"dt_data" date NOT NULL,
	"vl_entrada_realizada" numeric(15, 2) NOT NULL,
	"vl_saida_realizada" numeric(15, 2) NOT NULL,
	"vl_saldo_realizado" numeric(15, 2) NOT NULL,
	"vl_entrada_prevista" numeric(15, 2) NOT NULL,
	"vl_saida_prevista" numeric(15, 2) NOT NULL,
	"vl_saldo_previsto" numeric(15, 2) NOT NULL,
	CONSTRAINT "dashboard_daily_cash_flow_day_key" UNIQUE("client_id","dt_data")
);
--> statement-breakpoint
CREATE TABLE "dashboard_monthly_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"refresh_run_id" uuid NOT NULL,
	"dt_inicio_mes" date NOT NULL,
	"vl_receita" numeric(15, 2) NOT NULL,
	"vl_despesa" numeric(15, 2) NOT NULL,
	"vl_resultado" numeric(15, 2) NOT NULL,
	CONSTRAINT "dashboard_monthly_results_month_key" UNIQUE("client_id","dt_inicio_mes")
);
--> statement-breakpoint
CREATE TABLE "dashboard_overdue_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"refresh_run_id" uuid NOT NULL,
	"id_lancamento" text NOT NULL,
	"tp_lancamento" text NOT NULL,
	"nm_categoria" text,
	"nm_conta" text,
	"nm_contraparte" text,
	"dt_vencimento" date NOT NULL,
	"vl_lancamento" numeric(15, 2) NOT NULL,
	"nr_dias_atraso" integer NOT NULL,
	CONSTRAINT "dashboard_overdue_entries_entry_key" UNIQUE("client_id","id_lancamento"),
	CONSTRAINT "dashboard_overdue_entries_type_check" CHECK ("dashboard_overdue_entries"."tp_lancamento" in ('RECEITA', 'DESPESA'))
);
--> statement-breakpoint
CREATE TABLE "dashboard_refresh_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"source" text NOT NULL,
	"upload_id" uuid,
	"status" text DEFAULT 'queued' NOT NULL,
	"reference_date" date,
	"regime" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"dbt_tests_passed" boolean,
	"dbt_test_summary" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dashboard_refresh_runs_source_check" CHECK ("dashboard_refresh_runs"."source" in ('upload', 'conta_azul')),
	CONSTRAINT "dashboard_refresh_runs_status_check" CHECK ("dashboard_refresh_runs"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "dashboard_refresh_runs_regime_check" CHECK ("dashboard_refresh_runs"."regime" in ('caixa', 'competencia'))
);
--> statement-breakpoint
CREATE TABLE "dashboard_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"storage_path" text NOT NULL,
	"original_filename" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retain_until" timestamp with time zone NOT NULL,
	CONSTRAINT "dashboard_uploads_status_check" CHECK ("dashboard_uploads"."status" in ('pending', 'processed', 'failed', 'expired'))
);
--> statement-breakpoint
ALTER TABLE "conta_azul_connections" ADD CONSTRAINT "conta_azul_connections_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_category_totals" ADD CONSTRAINT "dashboard_category_totals_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_category_totals" ADD CONSTRAINT "dashboard_category_totals_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_category_totals" ADD CONSTRAINT "dashboard_category_totals_refresh_run_id_dashboard_refresh_runs_id_fk" FOREIGN KEY ("refresh_run_id") REFERENCES "public"."dashboard_refresh_runs"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_client_mappings" ADD CONSTRAINT "dashboard_client_mappings_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_client_mappings" ADD CONSTRAINT "dashboard_client_mappings_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_daily_cash_flow" ADD CONSTRAINT "dashboard_daily_cash_flow_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_daily_cash_flow" ADD CONSTRAINT "dashboard_daily_cash_flow_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_daily_cash_flow" ADD CONSTRAINT "dashboard_daily_cash_flow_refresh_run_id_dashboard_refresh_runs_id_fk" FOREIGN KEY ("refresh_run_id") REFERENCES "public"."dashboard_refresh_runs"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_monthly_results" ADD CONSTRAINT "dashboard_monthly_results_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_monthly_results" ADD CONSTRAINT "dashboard_monthly_results_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_monthly_results" ADD CONSTRAINT "dashboard_monthly_results_refresh_run_id_dashboard_refresh_runs_id_fk" FOREIGN KEY ("refresh_run_id") REFERENCES "public"."dashboard_refresh_runs"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_overdue_entries" ADD CONSTRAINT "dashboard_overdue_entries_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_overdue_entries" ADD CONSTRAINT "dashboard_overdue_entries_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_overdue_entries" ADD CONSTRAINT "dashboard_overdue_entries_refresh_run_id_dashboard_refresh_runs_id_fk" FOREIGN KEY ("refresh_run_id") REFERENCES "public"."dashboard_refresh_runs"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_refresh_runs" ADD CONSTRAINT "dashboard_refresh_runs_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_refresh_runs" ADD CONSTRAINT "dashboard_refresh_runs_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_refresh_runs" ADD CONSTRAINT "dashboard_refresh_runs_upload_id_dashboard_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "public"."dashboard_uploads"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_uploads" ADD CONSTRAINT "dashboard_uploads_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_uploads" ADD CONSTRAINT "dashboard_uploads_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "dashboard_refresh_runs_client_id_created_at_idx" ON "dashboard_refresh_runs" USING btree ("client_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "dashboard_uploads_client_id_idx" ON "dashboard_uploads" USING btree ("client_id");
--> statement-breakpoint
-- Hand-written below (PNL-01.2), like 0001_office_rls.sql. Every table has the office_isolation
-- policy. Office members (trs_app) edit the mapping, register uploads, request refreshes and read
-- the marts; only the refresh job (trs_job) writes the marts and the run results. Both roles bind
-- the office with withOffice(), so the job also writes one office at a time.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'trs_job') THEN
    CREATE ROLE trs_job NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dashboard_client_mappings', 'dashboard_uploads',
    'dashboard_refresh_runs', 'dashboard_monthly_results', 'dashboard_daily_cash_flow',
    'dashboard_overdue_entries', 'dashboard_category_totals', 'conta_azul_connections'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "office_isolation" ON %I USING ("office_id" = public.app_current_office_id()) WITH CHECK ("office_id" = public.app_current_office_id())', t);
    -- Like 0008_office_settings.sql: service_role bypasses row-level security.
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('REVOKE ALL ON %I FROM service_role', t);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "dashboard_client_mappings" TO trs_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "dashboard_uploads" TO trs_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "dashboard_refresh_runs" TO trs_app;
--> statement-breakpoint
GRANT SELECT ON "dashboard_monthly_results", "dashboard_daily_cash_flow", "dashboard_overdue_entries", "dashboard_category_totals" TO trs_app;
--> statement-breakpoint
-- The token columns are pending (ADR 011); the authorisation callback will set the status.
GRANT SELECT, INSERT, UPDATE, DELETE ON "conta_azul_connections" TO trs_app;
--> statement-breakpoint
GRANT SELECT ON "offices", "clients", "dashboard_client_mappings" TO trs_job;
--> statement-breakpoint
GRANT SELECT, UPDATE ("status") ON "dashboard_uploads" TO trs_job;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "dashboard_refresh_runs" TO trs_job;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "dashboard_monthly_results", "dashboard_daily_cash_flow", "dashboard_overdue_entries", "dashboard_category_totals" TO trs_job;
--> statement-breakpoint
GRANT SELECT, UPDATE ON "conta_azul_connections" TO trs_job;
