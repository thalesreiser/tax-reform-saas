CREATE TABLE "simulations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"profile_version" integer NOT NULL,
	"scenarios" text[] NOT NULL,
	"from_year" integer NOT NULL,
	"to_year" integer NOT NULL,
	"label" text,
	"status" text NOT NULL,
	"result" jsonb,
	"engine_tags" text[] NOT NULL,
	"rule_versions" text[] NOT NULL,
	"provisional" boolean NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "simulations_label_check" CHECK (char_length("simulations"."label") between 1 and 120),
	CONSTRAINT "simulations_years_check" CHECK ("simulations"."from_year" between 2026 and "simulations"."to_year" and "simulations"."to_year" <= 2033),
	CONSTRAINT "simulations_scenarios_check" CHECK (cardinality("simulations"."scenarios") > 0 and "simulations"."scenarios" <@ array['simples_nacional', 'simples_hybrid', 'lucro_presumido', 'lucro_real']::text[]),
	CONSTRAINT "simulations_status_check" CHECK ("simulations"."status" in ('done', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "simulations" ADD CONSTRAINT "simulations_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "simulations" ADD CONSTRAINT "simulations_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "simulations" ADD CONSTRAINT "simulations_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "simulations_client_created_idx" ON "simulations" USING btree ("client_id","created_at");
--> statement-breakpoint
-- Hand-written below (BE-02.4), like 0020_api_usage.sql: a simulation belongs to its office.
ALTER TABLE "simulations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "simulations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "office_isolation" ON "simulations"
  USING ("office_id" = public.app_current_office_id())
  WITH CHECK ("office_id" = public.app_current_office_id());
--> statement-breakpoint
-- A stored simulation is a record (RF-06): the API inserts and reads it, never edits it.
GRANT SELECT, INSERT ON "simulations" TO trs_app;
