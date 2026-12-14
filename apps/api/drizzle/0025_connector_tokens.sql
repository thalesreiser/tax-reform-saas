ALTER TYPE "public"."audit_action" ADD VALUE 'connector.pairing_code_created';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'connector.token_paired';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'connector.token_rotated';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'connector.token_revoked';--> statement-breakpoint
ALTER TYPE "public"."audit_resource_type" ADD VALUE 'connector_token';--> statement-breakpoint
CREATE TABLE "connector_pairing_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code_hash" text NOT NULL,
	"replaces_token_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "connector_pairing_codes_code_hash_key" UNIQUE("code_hash"),
	CONSTRAINT "connector_pairing_codes_name_check" CHECK (char_length("connector_pairing_codes"."name") between 1 and 100),
	CONSTRAINT "connector_pairing_codes_code_hash_check" CHECK ("connector_pairing_codes"."code_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "connector_pairing_codes_expiry_check" CHECK ("connector_pairing_codes"."expires_at" > "connector_pairing_codes"."created_at")
);
--> statement-breakpoint
CREATE TABLE "connector_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"name" text NOT NULL,
	"lookup_id" char(12) NOT NULL,
	"secret_hash" text NOT NULL,
	"connector_version" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"rotated_from_id" uuid,
	CONSTRAINT "connector_tokens_lookup_id_key" UNIQUE("lookup_id"),
	CONSTRAINT "connector_tokens_name_check" CHECK (char_length("connector_tokens"."name") between 1 and 100),
	CONSTRAINT "connector_tokens_lookup_id_check" CHECK ("connector_tokens"."lookup_id" ~ '^[0-9a-f]{12}$'),
	CONSTRAINT "connector_tokens_secret_hash_check" CHECK ("connector_tokens"."secret_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "connector_tokens_version_check" CHECK ("connector_tokens"."connector_version" ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$')
);
--> statement-breakpoint
ALTER TABLE "connector_pairing_codes" ADD CONSTRAINT "connector_pairing_codes_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_pairing_codes" ADD CONSTRAINT "connector_pairing_codes_replaces_token_id_connector_tokens_id_fk" FOREIGN KEY ("replaces_token_id") REFERENCES "public"."connector_tokens"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_tokens" ADD CONSTRAINT "connector_tokens_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connector_pairing_codes_office_id_idx" ON "connector_pairing_codes" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "connector_tokens_office_id_idx" ON "connector_tokens" USING btree ("office_id");
--> statement-breakpoint
-- Hand-written below (DOM-03.1), like 0019_api_keys.sql: tokens and codes belong to their office.
ALTER TABLE "connector_tokens" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "connector_tokens" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "office_isolation" ON "connector_tokens"
  USING ("office_id" = public.app_current_office_id())
  WITH CHECK ("office_id" = public.app_current_office_id());
--> statement-breakpoint
ALTER TABLE "connector_pairing_codes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "connector_pairing_codes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "office_isolation" ON "connector_pairing_codes"
  USING ("office_id" = public.app_current_office_id())
  WITH CHECK ("office_id" = public.app_current_office_id());
--> statement-breakpoint
-- Tokens are issued and revoked, never deleted or edited by the API: only the usage stamp and the
-- revocation columns can change. Codes are only created by the API; they are consumed through
-- connector_pairing_code_redeem() below.
GRANT SELECT, INSERT ON "connector_tokens" TO trs_app;
--> statement-breakpoint
GRANT UPDATE ("last_used_at", "revoked_at", "revoked_by") ON "connector_tokens" TO trs_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "connector_pairing_codes" TO trs_app;
--> statement-breakpoint
-- The connector has no office yet when it exchanges a code, so row-level security hides every
-- code. This function consumes the one unused, unexpired code with the given hash (single use,
-- checked against the database clock) and returns its office. Like api_key_by_lookup_id() it is
-- SECURITY DEFINER (owned by the migration role), has an empty search_path and is executable by
-- trs_app only.
CREATE FUNCTION public.connector_pairing_code_redeem(p_code_hash text)
  RETURNS TABLE (
    id uuid,
    office_id uuid,
    name text,
    replaces_token_id uuid
  )
  LANGUAGE sql
  VOLATILE
  SECURITY DEFINER
  SET search_path = ''
  AS $$
UPDATE public.connector_pairing_codes AS c
SET used_at = now()
WHERE c.code_hash = p_code_hash
  AND c.used_at IS NULL
  AND c.expires_at > now()
RETURNING c.id, c.office_id, c.name, c.replaces_token_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.connector_pairing_code_redeem(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.connector_pairing_code_redeem(text) TO trs_app;
