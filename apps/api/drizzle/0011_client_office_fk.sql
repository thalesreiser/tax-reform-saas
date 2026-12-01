-- Hand-written guard (SEC): stop before adding the constraints if any row already points at a client
-- of another office. Nothing is deleted; the offending rows must be fixed by hand first.
DO $$
DECLARE
  t text;
  n bigint;
  bad text := '';
BEGIN
  FOREACH t IN ARRAY ARRAY['client_fiscal_profiles', 'client_sales_mix',
    'client_creditable_purchases', 'dashboard_client_mappings', 'dashboard_uploads',
    'dashboard_refresh_runs', 'dashboard_monthly_results', 'dashboard_daily_cash_flow',
    'dashboard_overdue_entries', 'dashboard_category_totals'] LOOP
    EXECUTE format('SELECT count(*) FROM %I r JOIN "clients" c ON c."id" = r."client_id" WHERE c."office_id" <> r."office_id"', t)
      INTO n;
    IF n > 0 THEN
      bad := bad || format(' %s=%s', t, n);
    END IF;
  END LOOP;
  IF bad <> '' THEN
    RAISE EXCEPTION 'rows whose office_id differs from their client''s office:%', bad;
  END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_office_id_id_key" UNIQUE("office_id","id");
--> statement-breakpoint
ALTER TABLE "client_creditable_purchases" ADD CONSTRAINT "client_creditable_purchases_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD CONSTRAINT "client_fiscal_profiles_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "client_sales_mix" ADD CONSTRAINT "client_sales_mix_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_category_totals" ADD CONSTRAINT "dashboard_category_totals_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_client_mappings" ADD CONSTRAINT "dashboard_client_mappings_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_daily_cash_flow" ADD CONSTRAINT "dashboard_daily_cash_flow_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_monthly_results" ADD CONSTRAINT "dashboard_monthly_results_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_overdue_entries" ADD CONSTRAINT "dashboard_overdue_entries_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_refresh_runs" ADD CONSTRAINT "dashboard_refresh_runs_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "dashboard_uploads" ADD CONSTRAINT "dashboard_uploads_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;
