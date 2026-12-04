ALTER TABLE "client_fiscal_profiles" ADD COLUMN "iss_rate" numeric(5, 4);--> statement-breakpoint
ALTER TABLE "client_fiscal_profiles" ADD CONSTRAINT "client_fiscal_profiles_iss_rate_check" CHECK ("client_fiscal_profiles"."iss_rate" between 2 and 5);
