ALTER TYPE "public"."audit_action" ADD VALUE 'simulation.share_link_created';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'simulation.share_link_revoked';--> statement-breakpoint
ALTER TYPE "public"."audit_resource_type" ADD VALUE 'simulation_share_link';--> statement-breakpoint
CREATE TABLE "simulation_share_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"office_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"simulation_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	CONSTRAINT "simulation_share_links_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "simulation_share_links_token_hash_check" CHECK ("simulation_share_links"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "simulation_share_links_expiry_check" CHECK ("simulation_share_links"."expires_at" > "simulation_share_links"."created_at")
);
--> statement-breakpoint
ALTER TABLE "simulation_share_links" ADD CONSTRAINT "simulation_share_links_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "simulation_share_links" ADD CONSTRAINT "simulation_share_links_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "simulation_share_links" ADD CONSTRAINT "simulation_share_links_simulation_id_simulations_id_fk" FOREIGN KEY ("simulation_id") REFERENCES "public"."simulations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "simulation_share_links" ADD CONSTRAINT "simulation_share_links_office_client_fk" FOREIGN KEY ("office_id","client_id") REFERENCES "public"."clients"("office_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "simulation_share_links_simulation_id_idx" ON "simulation_share_links" USING btree ("simulation_id");
--> statement-breakpoint
-- Hand-written below (BE-02.6), like 0019_api_keys.sql: a link belongs to its office.
ALTER TABLE "simulation_share_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "simulation_share_links" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "office_isolation" ON "simulation_share_links"
  USING ("office_id" = public.app_current_office_id())
  WITH CHECK ("office_id" = public.app_current_office_id());
--> statement-breakpoint
-- Links are created and revoked, never deleted or edited by the API: only the revocation columns
-- can change. The token hash and the expiry of a link are immutable.
GRANT SELECT, INSERT ON "simulation_share_links" TO trs_app;
--> statement-breakpoint
GRANT UPDATE ("revoked_at", "revoked_by") ON "simulation_share_links" TO trs_app;
--> statement-breakpoint
-- The business owner has no login, so row-level security hides every link and simulation. This
-- function returns the one finished simulation behind an active (not revoked, not expired) link
-- with the given token hash, and only the fields the owner's view needs: no office, client, user or
-- profile data. Expiry is checked here, against the database clock. Like api_key_by_lookup_id() it
-- is SECURITY DEFINER (owned by the migration role), has an empty search_path and is executable by
-- trs_app only.
CREATE FUNCTION public.simulation_by_share_token(p_token_hash text)
  RETURNS TABLE (
    label text,
    scenarios text[],
    from_year integer,
    to_year integer,
    result jsonb,
    engine_tags text[],
    rule_versions text[],
    provisional boolean,
    created_at timestamp with time zone,
    expires_at timestamp with time zone
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
  AS $$
SELECT s.label, s.scenarios, s.from_year, s.to_year, s.result, s.engine_tags, s.rule_versions,
  s.provisional, s.created_at, l.expires_at
FROM public.simulation_share_links AS l
JOIN public.simulations AS s ON s.id = l.simulation_id AND s.office_id = l.office_id
WHERE l.token_hash = p_token_hash
  AND l.revoked_at IS NULL
  AND l.expires_at > now()
  AND s.status = 'done'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.simulation_by_share_token(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.simulation_by_share_token(text) TO trs_app;
