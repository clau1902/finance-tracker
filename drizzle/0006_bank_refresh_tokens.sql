ALTER TABLE "accounts" ADD COLUMN "truelayer_refresh_token" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "truelayer_token_expires_at" timestamp;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "last_synced_at" timestamp;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "needs_reconnect" boolean DEFAULT false NOT NULL;