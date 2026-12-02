import {
  pgTable,
  serial,
  text,
  numeric,
  timestamp,
  integer,
  pgEnum,
  boolean,
  date,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

export const accountTypeEnum = pgEnum("account_type", [
  "checking",
  "savings",
  "credit",
  "investment",
]);

export const transactionTypeEnum = pgEnum("transaction_type", [
  "income",
  "expense",
  "transfer",
]);

export const categoryTypeEnum = pgEnum("category_type", ["income", "expense"]);

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  password: text("password").notNull(),
  // The user's main currency: budgets are set in it and the dashboard defaults to it.
  currency: text("currency").notNull().default("USD"),
  // When the user agreed to use the AI assistant, which sends their questions and related
  // figures to an outside service. Null means they have not (the assistant is off for them).
  aiConsentAt: timestamp("ai_consent_at"),
  // When the user proved the address is theirs (by clicking the link we emailed). Existing
  // users were marked as confirmed when this was introduced.
  emailVerifiedAt: timestamp("email_verified_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const accounts = pgTable("accounts", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  name: text("name").notNull(),
  type: accountTypeEnum("type").notNull().default("checking"),
  balance: numeric("balance", { precision: 12, scale: 2 })
    .notNull()
    .default("0"),
  currency: text("currency").notNull().default("USD"),
  color: text("color").notNull().default("#0d9488"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // Open banking fields (TrueLayer)
  externalAccountId: text("truelayer_account_id"),
  externalAccessToken: text("truelayer_access_token"),
  // Long-lived credential (needs the offline_access scope) used to get new access tokens.
  externalRefreshToken: text("truelayer_refresh_token"),
  externalTokenExpiresAt: timestamp("truelayer_token_expires_at"),
  lastSyncedAt: timestamp("last_synced_at"),
  // When the bank connection was authorized. Our own credential lifetime limits count from here.
  connectedAt: timestamp("bank_connected_at"),
  // Set when the bank connection can no longer be refreshed (consent expired/revoked).
  needsReconnect: boolean("needs_reconnect").notNull().default(false),
  retired: boolean("retired").notNull().default(false),
});

export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  name: text("name").notNull(),
  type: categoryTypeEnum("type").notNull(),
  color: text("color").notNull().default("#0d9488"),
  icon: text("icon").notNull().default("tag"),
});

export const transactions = pgTable("transactions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  description: text("description").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  type: transactionTypeEnum("type").notNull(),
  categoryId: integer("category_id").references(() => categories.id),
  accountId: integer("account_id")
    .references(() => accounts.id)
    .notNull(),
  date: timestamp("date").notNull().defaultNow(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  externalId: text("external_id"),
});

export const budgets = pgTable("budgets", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  categoryId: integer("category_id")
    .references(() => categories.id)
    .notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  month: integer("month").notNull(),
  year: integer("year").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  // One budget per category per month per user.
  uniqueIndex("budgets_user_category_month_year_idx").on(
    t.userId,
    t.categoryId,
    t.month,
    t.year
  ),
]);

// A savings goal follows one account: progress is how much its balance has grown
// since the goal was created (startingBalance), measured in the account's currency.
export const savingsGoals = pgTable("savings_goals", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  accountId: integer("account_id")
    .references(() => accounts.id, { onDelete: "cascade" })
    .notNull(),
  name: text("name").notNull(),
  targetAmount: numeric("target_amount", { precision: 12, scale: 2 }).notNull(),
  startingBalance: numeric("starting_balance", { precision: 12, scale: 2 }).notNull().default("0"),
  deadline: date("deadline", { mode: "string" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * One row per question answered by the AI assistant: how big it was and which
 * lookups it used, so the cost per question can be measured. Never the question,
 * the answer or any figures. Rows are removed after a while (see ai-usage.ts).
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    model: text("model").notNull(),
    /** Messages in the conversation when it was asked: long conversations cost more. */
    messageCount: integer("message_count").notNull(),
    /** Round trips to the model (each lookup adds one). */
    steps: integer("steps").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    /** Names of the lookups used, comma separated (names only). */
    tools: text("tools").notNull().default(""),
    durationMs: integer("duration_ms").notNull(),
  },
  (t) => [index("ai_usage_user_created_idx").on(t.userId, t.createdAt)]
);

export const merchantRules = pgTable("merchant_rules", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  // Normalized merchant label, see merchantKey() in lib/categorize.ts
  merchantKey: text("merchant_key").notNull(),
  categoryId: integer("category_id")
    .references(() => categories.id, { onDelete: "cascade" })
    .notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("merchant_rules_user_key_idx").on(t.userId, t.merchantKey),
]);

// Links we email so people can confirm an address. Only a hash of the token is stored, so a
// copy of the database cannot be used to confirm (or take over) an address.
export const emailVerificationTokens = pgTable("email_verification_tokens", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  // A hash of the token in the emailed link, never the token itself (column name kept from before).
  tokenHash: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  accounts: many(accounts),
  categories: many(categories),
  transactions: many(transactions),
  budgets: many(budgets),
}));

export const accountsRelations = relations(accounts, ({ one, many }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
  transactions: many(transactions),
}));

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  user: one(users, { fields: [categories.userId], references: [users.id] }),
  transactions: many(transactions),
  budgets: many(budgets),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  user: one(users, { fields: [transactions.userId], references: [users.id] }),
  account: one(accounts, {
    fields: [transactions.accountId],
    references: [accounts.id],
  }),
  category: one(categories, {
    fields: [transactions.categoryId],
    references: [categories.id],
  }),
}));

export const budgetsRelations = relations(budgets, ({ one }) => ({
  user: one(users, { fields: [budgets.userId], references: [users.id] }),
  category: one(categories, {
    fields: [budgets.categoryId],
    references: [categories.id],
  }),
}));

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;
export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;
export type Transaction = typeof transactions.$inferSelect;
export type NewTransaction = typeof transactions.$inferInsert;
export type Budget = typeof budgets.$inferSelect;
export type NewBudget = typeof budgets.$inferInsert;
export type SavingsGoal = typeof savingsGoals.$inferSelect;
export type NewSavingsGoal = typeof savingsGoals.$inferInsert;
