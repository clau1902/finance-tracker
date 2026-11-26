-- Reset tokens are now stored hashed. The old rows hold readable tokens (valid at most one hour),
-- so remove them; anyone mid-reset just asks for a new link.
DELETE FROM "password_reset_tokens";--> statement-breakpoint
ALTER TABLE "password_reset_tokens" DROP COLUMN "used";