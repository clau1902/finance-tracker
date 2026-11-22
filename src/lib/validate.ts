import { z } from "zod";

export const transactionSchema = z.object({
  description: z.string().min(1).max(200),
  amount: z.number().positive().max(999_999_999),
  type: z.enum(["income", "expense", "transfer"]),
  accountId: z.number().int().positive(),
  categoryId: z.number().int().positive().nullable().optional(),
  date: z.string().min(1),
  notes: z.string().max(500).nullable().optional(),
});

export const transactionPatchSchema = z.object({
  description: z.string().min(1).max(200).optional(),
  amount: z.number().positive().max(999_999_999).optional(),
  type: z.enum(["income", "expense", "transfer"]).optional(),
  accountId: z.number().int().positive().optional(),
  categoryId: z.number().int().positive().nullable().optional(),
  date: z.string().min(1).optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const accountSchema = z.object({
  name: z.string().min(1).max(100),
  type: z.enum(["checking", "savings", "credit", "investment"]),
  balance: z.number().max(999_999_999).optional().default(0),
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
  amount: z.number().positive().max(999_999_999),
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2000).max(2100),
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
  email: z.string().email(),
  password: z
    .string()
    .min(12, "Password must be at least 12 characters")
    .max(100)
    .regex(/[A-Za-z]/, "Password must contain a letter")
    .regex(/[0-9]/, "Password must contain a number"),
});
