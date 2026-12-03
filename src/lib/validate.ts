import { z } from "zod";
import { CURRENCY_CODES } from "@/lib/currencies";
import { isCalendarDay } from "@/lib/goals";

/** True when `n` has at most 2 decimal places (tolerating float representation error). */
export function hasAtMostTwoDecimals(n: number): boolean {
  return Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
}

const MONEY_MESSAGE = "Amount can have at most 2 decimal places";
const money = (max: number) => z.number().max(max).refine(hasAtMostTwoDecimals, MONEY_MESSAGE);
const positiveMoney = (max: number) => z.number().positive().max(max).refine(hasAtMostTwoDecimals, MONEY_MESSAGE);

export const transactionSchema = z.object({
  description: z.string().min(1).max(200),
  amount: positiveMoney(999_999_999),
  type: z.enum(["income", "expense", "transfer"]),
  accountId: z.number().int().positive(),
  categoryId: z.number().int().positive().nullable().optional(),
  date: z.string().min(1),
  notes: z.string().max(500).nullable().optional(),
});

export const transactionPatchSchema = z.object({
  description: z.string().min(1).max(200).optional(),
  amount: positiveMoney(999_999_999).optional(),
  type: z.enum(["income", "expense", "transfer"]).optional(),
  accountId: z.number().int().positive().optional(),
  categoryId: z.number().int().positive().nullable().optional(),
  date: z.string().min(1).optional(),
  notes: z.string().max(500).nullable().optional(),
});

const currencyCode = z.string().refine((c) => CURRENCY_CODES.includes(c), "Unsupported currency");

export const userCurrencySchema = z.object({ currency: currencyCode });

export const accountSchema = z.object({
  name: z.string().min(1).max(100),
  currency: currencyCode.optional(),
  type: z.enum(["checking", "savings", "credit", "investment"]),
  balance: money(999_999_999).optional().default(0),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});

export const accountPatchSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  type: z.enum(["checking", "savings", "credit", "investment"]).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  retired: z.boolean().optional(),
});

export const budgetSchema = z.object({
  categoryId: z.number().int().positive(),
  amount: positiveMoney(999_999_999),
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2000).max(2100),
});

/** Change a budget's limit. Category and month stay fixed: they are what makes a budget unique. */
export const budgetPatchSchema = z.object({
  amount: positiveMoney(999_999_999),
});

/** Copy the previous month's budgets into the given month. */
export const copyBudgetsSchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2000).max(2100),
});

export const categorySchema = z.object({
  name: z.string().min(1).max(100),
  type: z.enum(["income", "expense"]),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  icon: z.string().max(50).optional().default("tag"),
});

export const categoryPatchSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  type: z.enum(["income", "expense"]).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  icon: z.string().max(50).optional(),
});

export const registerSchema = z.object({
  name: z.string().min(1).max(100),
  // Stored lowercase: capital letters never make an address a different person's.
  email: z.string().trim().toLowerCase().email(),
  password: z
    .string()
    .min(12, "Password must be at least 12 characters")
    .max(100)
    .regex(/[A-Za-z]/, "Password must contain a letter")
    .regex(/[0-9]/, "Password must contain a number"),
  // Chosen at sign-up so nobody ends up with a currency they never picked.
  currency: currencyCode,
});

const calendarDay = z.string().refine(isCalendarDay, "Deadline must be a valid date");

export const goalSchema = z.object({
  name: z.string().trim().min(1).max(100),
  accountId: z.number().int().positive(),
  targetAmount: positiveMoney(999_999_999),
  deadline: calendarDay.nullable().optional(),
  /** Count the money already in the account towards the goal (default: only what is added from now on). */
  countExisting: z.boolean().optional().default(false),
});

/** Change a goal. The account stays fixed: progress is measured against its balance when the goal began. */
export const goalPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    targetAmount: positiveMoney(999_999_999).optional(),
    deadline: calendarDay.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

/** Deleting an account asks for the password again, so a forgotten open session cannot do it. */
export const deleteAccountSchema = z.object({ password: z.string().min(1).max(200) });

export const aiConsentSchema = z.object({ enabled: z.boolean() });

/** File a merchant's uncategorized expenses under a category, and remember the choice for future imports. */
export const categorizeMerchantSchema = z.object({
  /** A transaction description from that merchant; the merchant is worked out from it. */
  merchant: z.string().trim().min(1).max(200),
  categoryId: z.number().int().positive(),
});
