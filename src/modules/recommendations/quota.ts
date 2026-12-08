import "server-only";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { quotaSchema } from "./quota-contract";

const reservationSchema = quotaSchema.extend({ kind: z.enum(["reserved", "busy", "exhausted"]) });
const settlementSchema = z.union([
  quotaSchema.extend({ kind: z.literal("settled") }),
  z.object({ kind: z.literal("ignored") }),
]);

export class QuotaUnavailableError extends Error {
  constructor() {
    super("We couldn’t update your token allowance. Please try again shortly.");
  }
}

export function createQuotaStore() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new QuotaUnavailableError();
  // This client has no browser cookies and never uses a NEXT_PUBLIC_ secret.
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return {
    async reserve(userId: string, requestId: string, tokens: number) {
      try {
        const { data, error } = await client
          .rpc("reserve_ai_tokens", {
            p_user_id: userId,
            p_request_id: requestId,
            p_tokens: tokens,
          })
          .abortSignal(AbortSignal.timeout(10_000));
        if (error) throw new QuotaUnavailableError();
        return reservationSchema.parse(data);
      } catch {
        throw new QuotaUnavailableError();
      }
    },
    async settle(userId: string, requestId: string, actualTokens: number | undefined) {
      try {
        const { data, error } = await client
          .rpc("settle_ai_tokens", {
            p_user_id: userId,
            p_request_id: requestId,
            p_actual_tokens: actualTokens ?? null,
          })
          .abortSignal(AbortSignal.timeout(10_000));
        if (error) throw new QuotaUnavailableError();
        return settlementSchema.parse(data);
      } catch {
        throw new QuotaUnavailableError();
      }
    },
  };
}
