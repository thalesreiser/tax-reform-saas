CREATE TABLE "dashboard_cash_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"refresh_run_id" uuid NOT NULL,
	"dt_saldo" date NOT NULL,
	"vl_saldo" numeric(15, 2) NOT NULL,
	"nr_contas" integer NOT NULL,
	CONSTRAINT "dashboard_cash_balances_client_key" UNIQUE("client_id")
);
--> statement-breakpoint
ALTER TABLE "dashboard_cash_balances" ADD CONSTRAINT "dashboard_cash_balances_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_cash_balances" ADD CONSTRAINT "dashboard_cash_balances_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_cash_balances" ADD CONSTRAINT "dashboard_cash_balances_refresh_run_id_dashboard_refresh_runs_id_fk" FOREIGN KEY ("refresh_run_id") REFERENCES "public"."dashboard_refresh_runs"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_cash_balances" ADD CONSTRAINT "dashboard_cash_balances_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Hand-written below (INT-01.4), like 0010_dashboard.sql: office_isolation policy, office members
-- (trs_app) read, only the refresh job (trs_job) writes.
ALTER TABLE "dashboard_cash_balances" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "dashboard_cash_balances" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "office_isolation" ON "dashboard_cash_balances" USING ("office_id" = public.app_current_office_id()) WITH CHECK ("office_id" = public.app_current_office_id());
--> statement-breakpoint
DO $$
BEGIN
  -- Like 0008_office_settings.sql: service_role bypasses row-level security.
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON "dashboard_cash_balances" FROM service_role;
  END IF;
END
$$;
--> statement-breakpoint
GRANT SELECT ON "dashboard_cash_balances" TO trs_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "dashboard_cash_balances" TO trs_job;
