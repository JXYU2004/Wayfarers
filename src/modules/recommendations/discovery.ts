import { z } from "zod";
import { profileSchema } from "@/modules/travel-profile/contract";
import { recommendationResponseSchema } from "./contract";

export const discoveryStateSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ready"),
    generationId: z.uuid(),
    input: profileSchema,
    response: recommendationResponseSchema,
  }),
  z.object({ status: z.literal("pending") }),
  z.object({ status: z.literal("missing") }),
  z.object({ status: z.literal("missing-profile") }),
  z.object({ status: z.literal("failed"), message: z.string() }),
  z.object({ status: z.literal("unavailable"), message: z.string() }),
  z.object({ status: z.literal("unauthenticated") }),
  z.object({
    status: z.literal("rate-limited"),
    retryAfter: z.number().int().positive(),
    message: z.string(),
  }),
]);
export type DiscoveryState = z.infer<typeof discoveryStateSchema>;
