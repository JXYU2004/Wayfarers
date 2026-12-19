import "server-only";
import { z } from "zod";
import { completedRecommendationSchema } from "./read-contract";

// Validate responses from the generation SQL functions, not Gemini's output format.
const admittedSchema = z.strictObject({
  kind: z.literal("admitted"),
  workId: z.uuid(),
  reservedTokens: z.number().int().positive(),
  resetAt: z.iso.datetime({ offset: true }),
});
export const admissionSchema = z.discriminatedUnion("kind", [
  admittedSchema,
  z.strictObject({ kind: z.literal("existing-work") }),
  z.strictObject({ kind: z.literal("missing-profile") }),
  z.strictObject({ kind: z.literal("request-changed") }),
  z.strictObject({ kind: z.literal("cancelled"), requestId: z.uuid(), workId: z.uuid() }),
  z.strictObject({
    kind: z.literal("allowance-exhausted"),
    resetAt: z.iso.datetime({ offset: true }).nullable(),
  }),
]);
export const finalizationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("completed"), recommendation: completedRecommendationSchema }),
  z.strictObject({ kind: z.literal("failed") }),
  z.strictObject({ kind: z.literal("already-finalized") }),
]);
export type AdmittedGeneration = z.infer<typeof admittedSchema> & {
  ownerId: string;
  requestId: string;
};
