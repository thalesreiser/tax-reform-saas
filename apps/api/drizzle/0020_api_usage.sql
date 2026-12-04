CREATE TABLE "api_usage" (
	"office_id" uuid NOT NULL,
	"api_key_id" uuid NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"request_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "api_usage_pkey" PRIMARY KEY("api_key_id","window_start"),
	CONSTRAINT "api_usage_request_count_check" CHECK ("api_usage"."request_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "api_usage" ADD CONSTRAINT "api_usage_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_usage" ADD CONSTRAINT "api_usage_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_usage_office_window_idx" ON "api_usage" USING btree ("office_id","window_start");
--> statement-breakpoint
-- Hand-written below (BE-03.2), like 0019_api_keys.sql: usage rows belong to their office.
ALTER TABLE "api_usage" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "api_usage" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "office_isolation" ON "api_usage"
  USING ("office_id" = public.app_current_office_id())
  WITH CHECK ("office_id" = public.app_current_office_id());
--> statement-breakpoint
-- The API only counts: it inserts a window and increments its counter, never deletes or rewrites it.
GRANT SELECT, INSERT ON "api_usage" TO trs_app;
--> statement-breakpoint
GRANT UPDATE ("request_count") ON "api_usage" TO trs_app;
