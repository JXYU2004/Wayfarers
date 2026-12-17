import { z } from "zod";

export const recommendationChangeKey = "wayfarers:recommendation-change:v1";

// Browser-only notification contract. These identifiers are hints, never server proof.
export const recommendationChangeSchema = z.strictObject({
  version: z.literal(1),
  senderId: z.uuid(),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  kind: z.enum(["saved", "completed"]),
  ownerId: z.uuid(),
});
export type RecommendationChange = Pick<
  z.infer<typeof recommendationChangeSchema>,
  "kind" | "ownerId"
>;

let senderId: string | undefined;
let sequence = 0;

// Sender helper: only confirmed saves/completions call this, never ordinary cache writes.
export function sendRecommendationChange(change: RecommendationChange) {
  try {
    senderId ??= window.crypto.randomUUID();
    const message = recommendationChangeSchema.parse({
      ...change,
      version: 1,
      senderId,
      sequence: ++sequence,
    });
    window.localStorage.setItem(recommendationChangeKey, JSON.stringify(message));
  } catch {
    // Notification failure must not undo a save/completion. Return checks remain available.
  }
}

// Receiver helper: subscribe once per provider; the returned function removes the listener.
export function listenForRecommendationChanges(onChange: (ownerId: string | null) => void) {
  const received = new Map<string, number>();
  const receive = (event: StorageEvent) => {
    try {
      // Only handle localStorage events. The application does not currently use sessionStorage.
      if (event.storageArea !== window.localStorage) return;
      // A clear or notification removal carries no owner proof; request a server recheck.
      if (
        event.key === null ||
        (event.key === recommendationChangeKey && event.newValue === null)
      ) {
        onChange(null);
        return;
      }
      // Only removal matters here. Ordinary request-cache writes must never cause an echo.
      if (event.newValue === null) {
        const owner = z
          .uuid()
          .safeParse(event.key?.replace(/^wayfarers:recommendation-request:v1:/, ""));
        if (event.key?.startsWith("wayfarers:recommendation-request:v1:") && owner.success)
          onChange(owner.data);
        return;
      }
      if (event.key !== recommendationChangeKey) return;
      const parsed = recommendationChangeSchema.safeParse(JSON.parse(event.newValue));
      if (!parsed.success) return;
      const message = parsed.data;
      if (
        message.senderId === senderId ||
        message.sequence <= (received.get(message.senderId) ?? 0)
      )
        return;
      // Sequence numbers order messages from one document only; UUIDs/timestamps do not order saves.
      received.set(message.senderId, message.sequence);
      onChange(message.ownerId);
    } catch {
      // Malformed messages and blocked storage leave the current visit's memory untouched.
    }
  };
  window.addEventListener("storage", receive);
  return () => window.removeEventListener("storage", receive);
}
