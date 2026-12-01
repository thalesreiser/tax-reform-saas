ALTER TABLE "conta_azul_connections" ADD COLUMN "token_ciphertext" text;--> statement-breakpoint
ALTER TABLE "conta_azul_connections" ADD COLUMN "token_key_version" integer;--> statement-breakpoint
ALTER TABLE "conta_azul_connections" ADD COLUMN "token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conta_azul_connections" ADD CONSTRAINT "conta_azul_connections_token_check" CHECK (("conta_azul_connections"."token_ciphertext" is null) = ("conta_azul_connections"."token_key_version" is null) and ("conta_azul_connections"."token_ciphertext" is null) = ("conta_azul_connections"."token_expires_at" is null));
