ALTER TABLE "users" ADD COLUMN "currency" text DEFAULT 'USD' NOT NULL;
--> statement-breakpoint
-- Existing users: use the currency of most of their active accounts (ties go to the alphabetically first).
UPDATE "users" u SET "currency" = c.currency
FROM (
  SELECT DISTINCT ON (user_id) user_id, currency
  FROM (
    SELECT user_id, currency, count(*) AS n
    FROM "accounts"
    WHERE retired = false
    GROUP BY user_id, currency
  ) counts
  ORDER BY user_id, n DESC, currency ASC
) c
WHERE u.id = c.user_id;
