ALTER TYPE "public"."audit_action" ADD VALUE 'api_key.created';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'api_key.rotated';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'api_key.revoked';--> statement-breakpoint
ALTER TYPE "public"."audit_resource_type" ADD VALUE 'api_key';--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"environment" text NOT NULL,
	"lookup_id" char(12) NOT NULL,
	"secret_hash" text NOT NULL,
	"scopes" text[] NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"rotated_from_id" uuid,
	CONSTRAINT "api_keys_lookup_id_key" UNIQUE("lookup_id"),
	CONSTRAINT "api_keys_name_check" CHECK (char_length("api_keys"."name") between 1 and 100),
	CONSTRAINT "api_keys_environment_check" CHECK ("api_keys"."environment" in ('live', 'test')),
	CONSTRAINT "api_keys_lookup_id_check" CHECK ("api_keys"."lookup_id" ~ '^[0-9a-f]{12}$'),
	CONSTRAINT "api_keys_secret_hash_check" CHECK ("api_keys"."secret_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "api_keys_scopes_check" CHECK (cardinality("api_keys"."scopes") > 0 and "api_keys"."scopes" <@ array['calculations:write', 'xml:write', 'reference:read']::text[])
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_keys_client_id_idx" ON "api_keys" USING btree ("client_id");
--> statement-breakpoint
-- Hand-written below (BE-03.1), like 0009_client_fiscal_profile.sql: a key belongs to its office.
ALTER TABLE "api_keys" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "api_keys" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "office_isolation" ON "api_keys"
  USING ("office_id" = public.app_current_office_id())
  WITH CHECK ("office_id" = public.app_current_office_id());
--> statement-breakpoint
-- Keys are created and revoked, never deleted or edited by the API: only the usage stamp and the
-- revocation columns can change. The secret hash and the scopes of a key are immutable.
GRANT SELECT, INSERT ON "api_keys" TO trs_app;
--> statement-breakpoint
GRANT UPDATE ("last_used_at", "revoked_at", "revoked_by") ON "api_keys" TO trs_app;
--> statement-breakpoint
-- A request with an API key has no office yet, so row-level security hides every key. This function
-- returns the one key with the given public lookup id (never a list), for the constant-time hash
-- comparison in src/api-keys/plugin.ts. Like 0016_dashboard_job_offices.sql it is SECURITY DEFINER
-- (owned by the migration role), has an empty search_path and is executable by trs_app only.
CREATE FUNCTION public.api_key_by_lookup_id(p_lookup_id text)
  RETURNS TABLE (
    id uuid,
    office_id uuid,
    client_id uuid,
    environment text,
    secret_hash text,
    scopes text[],
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
  AS $$
SELECT k.id, k.office_id, k.client_id, k.environment, k.secret_hash, k.scopes, k.expires_at,
  k.revoked_at
FROM public.api_keys AS k
WHERE k.lookup_id = p_lookup_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.api_key_by_lookup_id(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.api_key_by_lookup_id(text) TO trs_app;
