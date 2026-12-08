import { z } from "zod";

export const quotaSchema = z.object({
  weeklyLimit: z.number().int().positive(),
  tokensLeft: z.number().int().nonnegative(),
  resetAt: z.string().datetime({ offset: true }).nullable(),
});
export type TokenQuota = z.infer<typeof quotaSchema>;
