import { expect, it, vi } from "vitest";
import baseline from "../../docs/stage-3/experiments/initial-baseline.json" with { type: "json" };
import { prepareItineraryFixture } from "../../scripts/itinerary-fixture";
import { createFollowUpSession } from "@/modules/itinerary/follow-up-session";
import { ItineraryFollowUpError } from "@/modules/itinerary/follow-up-provider-contract";

const { input, output } = prepareItineraryFixture(baseline);
const seed = { ...input, itinerary: output };

it("sends successful clarification history and the latest accepted plan on the next turn", async () => {
  const revised = structuredClone(output);
  revised.days[0].activities.afternoon = ["Free time and rest."];
  const generate = vi
    .fn()
    .mockResolvedValueOnce({ reply: "Keep the existing dates?", itinerary: null })
    .mockResolvedValueOnce({ reply: "Saturday is now quieter.", itinerary: revised })
    .mockResolvedValueOnce({ reply: "You have a free afternoon.", itinerary: null });
  const session = createFollowUpSession(seed, { maxCalls: 3, generate });
  await session.submit("Split up Saturday's activities.");
  expect(session.snapshot().itinerary).toEqual(output);
  await session.submit("Yes, keep the dates and give me a free afternoon.");
  expect(session.snapshot().itinerary).toEqual(revised);
  await session.submit("What changed?");
  expect(generate.mock.calls[1][0]).toMatchObject({
    recommendationForm: input.recommendationForm,
    conversation: [
      { role: "user", text: "Split up Saturday's activities." },
      { role: "assistant", text: "Keep the existing dates?" },
    ],
  });
  expect(generate.mock.calls[2][0].itinerary).toEqual(revised);
  expect(generate.mock.calls[2][0].conversation).toHaveLength(4);
  expect(seed.itinerary).toEqual(output);
});

it("preserves the last successful state on failure, counts failed calls, and never retries", async () => {
  const generate = vi
    .fn()
    .mockRejectedValueOnce(new ItineraryFollowUpError("timeout"))
    .mockResolvedValueOnce({ reply: "Here is the explanation.", itinerary: null });
  const session = createFollowUpSession(seed, { maxCalls: 2, generate });
  expect(await session.submit("Explain Saturday.")).toEqual({ kind: "failed", code: "timeout" });
  expect(session.snapshot()).toMatchObject({ itinerary: output, conversation: [], attempts: 1 });
  await session.submit("Explain Saturday.");
  expect(generate.mock.calls[1][0].conversation).toEqual([]);
  expect(await session.submit("Another question")).toEqual({
    kind: "rejected",
    reason: "call-limit",
  });
  expect(generate).toHaveBeenCalledTimes(2);
});

it("rejects malformed revisions without accepting their reply or changing the plan", async () => {
  const generate = vi.fn().mockResolvedValue({ reply: "Updated", itinerary: { days: [] } });
  const session = createFollowUpSession(seed, { maxCalls: 1, generate });
  expect(await session.submit("Move the castle visit.")).toEqual({
    kind: "failed",
    code: "invalid-response",
  });
  expect(session.snapshot()).toMatchObject({ itinerary: output, conversation: [] });
});

it("does not call a provider for blanks, closed sessions or oversized context", async () => {
  const generate = vi.fn();
  const session = createFollowUpSession(seed, { maxCalls: 1, generate });
  expect(await session.submit("  ")).toEqual({ kind: "rejected", reason: "blank-message" });
  expect(await session.submit("a".repeat(70_000))).toEqual({
    kind: "failed",
    code: "context-limit",
  });
  session.close();
  expect(await session.submit("Hello")).toEqual({ kind: "rejected", reason: "closed" });
  expect(generate).not.toHaveBeenCalled();
  expect(session.snapshot().attempts).toBe(0);
});

it("isolates snapshots and provider input from session state", async () => {
  const generate = vi.fn(async (provided) => {
    provided.recommendationForm.answers.tripName = "mutated";
    provided.itinerary.days = [];
    throw new Error("private provider details");
  });
  const session = createFollowUpSession(seed, { maxCalls: 1, generate });
  session.snapshot().itinerary.days = [];
  expect(await session.submit("Explain the plan")).toEqual({ kind: "failed", code: "provider" });
  expect(session.snapshot().itinerary).toEqual(output);
  expect(seed.recommendationForm).toEqual(input.recommendationForm);
});

it("prevents overlapping submissions and ignores results after session closure", async () => {
  let finish!: (value: { reply: string; itinerary: null }) => void;
  const generate = vi.fn(
    () =>
      new Promise<{ reply: string; itinerary: null }>((resolve) => {
        finish = resolve;
      }),
  );
  const session = createFollowUpSession(seed, { maxCalls: 2, generate });
  const pending = session.submit("First question");
  expect(await session.submit("Second question")).toEqual({ kind: "rejected", reason: "busy" });
  session.close();
  finish({ reply: "Too late", itinerary: null });
  expect(await pending).toEqual({ kind: "rejected", reason: "closed" });
  expect(session.snapshot().conversation).toEqual([]);
});
