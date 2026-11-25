-- Email addresses are now compared without regard to capital letters.
-- Lowercase every address that is safe to lowercase (no other user would end up with the same one).
UPDATE "users" u
SET "email" = lower(u."email")
WHERE u."email" <> lower(u."email")
  AND NOT EXISTS (
    SELECT 1 FROM "users" o WHERE o."id" <> u."id" AND lower(o."email") = lower(u."email")
  );--> statement-breakpoint
-- Make two accounts for one address impossible from now on. If such a pair already exists the index
-- is skipped (and the pair is left alone) rather than stopping the app from starting.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "users" GROUP BY lower("email") HAVING count(*) > 1) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS "users_email_lower_idx" ON "users" (lower("email"));
  END IF;
END $$;
