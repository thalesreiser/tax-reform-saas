CREATE TABLE "client_st_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"ncm" text NOT NULL,
	"cest" text,
	"description" text,
	"share_percent" numeric(7, 4) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "client_state_benefits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"uf" char(2) NOT NULL,
	"code" text,
	"description" text NOT NULL,
	"legal_reference" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "pro_labore_12m" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "individual_contributors_12m" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "rat_percent" numeric(7, 4);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "fap" numeric(5, 4);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "fpas_code" char(3);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "cprb_option" boolean;--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "presumption_activity" text;--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "accounting_profit_12m" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "irpj_additions_12m" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "irpj_exclusions_12m" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "irpj_prior_losses" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "csll_additions_12m" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "csll_exclusions_12m" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD COLUMN "csll_prior_losses" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "client_st_products" ADD CONSTRAINT "client_st_products_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_st_products" ADD CONSTRAINT "client_st_products_client_id_client_fiscal_profiles_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."client_fiscal_profiles"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_st_products" ADD CONSTRAINT "client_st_products_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_state_benefits" ADD CONSTRAINT "client_state_benefits_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_state_benefits" ADD CONSTRAINT "client_state_benefits_client_id_client_fiscal_profiles_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."client_fiscal_profiles"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_state_benefits" ADD CONSTRAINT "client_state_benefits_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_st_products_client_id_idx" ON "client_st_products" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "client_state_benefits_client_id_idx" ON "client_state_benefits" USING btree ("client_id");--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD CONSTRAINT "client_fiscal_profiles_fpas_code_check" CHECK ("client_fiscal_profiles"."fpas_code" ~ '^[0-9]{3}$');--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD CONSTRAINT "client_fiscal_profiles_presumption_activity_check" CHECK ("client_fiscal_profiles"."presumption_activity" in ('fuel_resale', 'goods_and_industry', 'hospital_services', 'cargo_transport', 'passenger_transport', 'small_services', 'financial', 'services'));
--> statement-breakpoint
-- Hand-written below (BE-02.3b), like 0009_client_fiscal_profile.sql: the new lines belong to the
-- client's office.
ALTER TABLE "client_st_products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "client_st_products" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "office_isolation" ON "client_st_products"
  USING ("office_id" = public.app_current_office_id())
  WITH CHECK ("office_id" = public.app_current_office_id());
--> statement-breakpoint
ALTER TABLE "client_state_benefits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "client_state_benefits" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "office_isolation" ON "client_state_benefits"
  USING ("office_id" = public.app_current_office_id())
  WITH CHECK ("office_id" = public.app_current_office_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "client_st_products", "client_state_benefits" TO trs_app;
--> statement-breakpoint
-- Like 0009: service_role bypasses row-level security, so no grant on tenant tables.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON "client_st_products", "client_state_benefits" FROM service_role;
  END IF;
END
$$;
