CREATE TABLE "office_modules" (
	"office_id" uuid NOT NULL,
	"module" text NOT NULL,
	"enabled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	CONSTRAINT "office_modules_pkey" PRIMARY KEY("office_id","module"),
	CONSTRAINT "office_modules_module_check" CHECK ("office_modules"."module" in ('painel', 'relatorios'))
);
--> statement-breakpoint
ALTER TABLE "office_modules" ADD CONSTRAINT "office_modules_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Hand-written below (BE-04.3, ADR 013): an office sees only its own modules.
ALTER TABLE "office_modules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "office_modules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "office_isolation" ON "office_modules"
  USING ("office_id" = public.app_current_office_id())
  WITH CHECK ("office_id" = public.app_current_office_id());
--> statement-breakpoint
-- Read only for the API: no route can enable a module. Rows are written by the migration role
-- (docs/runbooks/office-modules.md) until PNL-04.1 links them to the subscription.
GRANT SELECT ON "office_modules" TO trs_app;
--> statement-breakpoint
-- Backfill: offices that already use the dashboard (a mapping, an upload, a refresh run or a
-- Conta Azul connection) keep it when the guard ships. Other offices start with no add-on.
INSERT INTO "office_modules" ("office_id", "module", "note")
SELECT o.office_id, 'painel', 'backfill BE-04.3: dashboard in use'
FROM (
  SELECT office_id FROM public.dashboard_client_mappings
  UNION SELECT office_id FROM public.dashboard_uploads
  UNION SELECT office_id FROM public.dashboard_refresh_runs
  UNION SELECT office_id FROM public.conta_azul_connections
) AS o
ON CONFLICT DO NOTHING;
