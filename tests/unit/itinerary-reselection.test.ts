import { expect, it, vi } from "vitest";
import {
  prepareReselectionFixture,
  reselectionCaseNames,
} from "../../scripts/itinerary-reselection-fixture";
import { createFollowUpSession } from "@/modules/itinerary/follow-up-session";
import { prepareFollowUpRequest } from "@/modules/itinerary/follow-up-request";
import { ItineraryFollowUpError } from "@/modules/itinerary/follow-up-provider-contract";
import type { ItinerarySelection, ItineraryFollowUpInput } from "@/modules/itinerary/contract";

it.each(reselectionCaseNames)(
  "%s preserves original form and accepted changes through a same-source update and next chat",
  async (name) => {
    const f = prepareReselectionFixture(name);
    const before = structuredClone(f);
    const generate = vi
      .fn()
      .mockResolvedValueOnce(f.output)
      .mockResolvedValueOnce({ reply: "Current priorities retained.", itinerary: null });
    const session = createFollowUpSession(f.seed, {
      maxCalls: 2,
      generate,
      selectionSource: f.source,
    });
    const first = session.snapshot();
    expect(JSON.parse(prepareFollowUpRequest(f.input).input)).toEqual(f.input);
    expect(f.input).toMatchObject({
      kind: "reselection",
      message: null,
      conversation: f.seed.conversation,
    });
    expect(f.input.recommendationForm!.answers.departureDate).toBe("2027-04-03");
    expect(f.input.itinerary!.days[0].date).toBe("2027-04-04");
    expect(await session.reselect(f.selection)).toEqual({ kind: "response", response: f.output });
    expect(generate.mock.calls[0][0]).toEqual(f.input);
    const updated = session.snapshot();
    expect(updated.recommendationId).toBe(first.recommendationId);
    expect(updated.selectedPlaces).toEqual(f.input.selectedPlaces);
    expect(updated.itinerary).toEqual(f.output.itinerary);
    expect(updated.conversation).toEqual([
      ...first.conversation,
      { role: "assistant", text: f.output.reply },
    ]);
    await session.submit("Explain the current plan.");
    expect(generate.mock.calls[1][0]).toMatchObject({
      kind: "chat",
      selectedPlaces: f.input.selectedPlaces,
      itinerary: f.output.itinerary,
      conversation: updated.conversation,
      recommendationForm: f.seed.recommendationForm,
    });
    expect(f).toEqual(before);
  },
);

it("models addition, removal and a genuinely disjoint A-to-C selection without mixing sources", () => {
  const add = prepareReselectionFixture("reselection-add"),
    remove = prepareReselectionFixture("reselection-remove"),
    c = prepareReselectionFixture("reselection-disjoint");
  expect(add.selection.selectedPlaces).toHaveLength(3);
  expect(remove.selection.selectedPlaces).toHaveLength(1);
  const keys = new Set(c.originalSelection.selectedPlaces.map((r) => `${r.category}:${r.index}`));
  expect(c.selection.selectedPlaces.every((r) => !keys.has(`${r.category}:${r.index}`))).toBe(true);
  expect(c.input.selectedPlaces[0].place.place_name).toBe("Kyoto Botanical Gardens");
  expect(new Set([add, remove, c].map((f) => f.source.recommendationId)).size).toBe(1);
});

it.each(["timeout", "invalid", "throw"])(
  "preserves the accepted plan, active selection and full history after %s without retries",
  async (kind) => {
    const f = prepareReselectionFixture("reselection-disjoint");
    const generate = vi.fn(async () => {
      if (kind === "timeout") throw new ItineraryFollowUpError("timeout");
      if (kind === "throw") throw new Error("private error");
      return { reply: "Incomplete", itinerary: { days: [] } };
    });
    const session = createFollowUpSession(f.seed, {
      maxCalls: 1,
      generate,
      selectionSource: f.source,
    });
    const before = session.snapshot();
    expect((await session.reselect(f.selection)).kind).toBe("failed");
    expect(session.snapshot()).toEqual({ ...before, attempts: 1, remainingCalls: 0 });
    expect(await session.reselect(f.selection)).toEqual({ kind: "rejected", reason: "call-limit" });
    expect(generate).toHaveBeenCalledOnce();
  },
);

it("keeps the most recent successful reselection when a later replacement fails", async () => {
  const f = prepareReselectionFixture("reselection-add"),
    c = prepareReselectionFixture("reselection-disjoint");
  const generate = vi
    .fn()
    .mockResolvedValueOnce(f.output)
    .mockRejectedValueOnce(new ItineraryFollowUpError("provider"));
  const session = createFollowUpSession(f.seed, {
    maxCalls: 2,
    generate,
    selectionSource: f.source,
  });
  await session.reselect(f.selection);
  const accepted = session.snapshot();
  await session.reselect(c.selection);
  expect(session.snapshot()).toEqual({ ...accepted, attempts: 2, remainingCalls: 0 });
});

it("retains plan and active priorities when a valid clarification has no replacement", async () => {
  const f = prepareReselectionFixture("reselection-disjoint");
  const generate = vi
    .fn()
    .mockResolvedValue({ reply: "Which date should the garden visit use?", itinerary: null });
  const session = createFollowUpSession(f.seed, {
    maxCalls: 1,
    generate,
    selectionSource: f.source,
  });
  const before = session.snapshot();
  expect((await session.reselect(f.selection)).kind).toBe("response");
  expect(session.snapshot().itinerary).toEqual(before.itinerary);
  expect(session.snapshot().selectedPlaces).toEqual(before.selectedPlaces);
  expect(session.snapshot().conversation).toEqual([
    ...before.conversation,
    { role: "assistant", text: "Which date should the garden visit use?" },
  ]);
});

it("rejects empty, unavailable and cross-source selections before consuming a call", async () => {
  const f = prepareReselectionFixture("reselection-disjoint"),
    generate = vi.fn();
  const session = createFollowUpSession(f.seed, {
    maxCalls: 2,
    generate,
    selectionSource: f.source,
  });
  const before = session.snapshot();
  for (const selection of [
    { ...f.selection, selectedPlaces: [] },
    { ...f.selection, recommendationId: "22222222-2222-4222-8222-222222222222" },
    { ...f.selection, selectedPlaces: [{ category: "nature_and_scenery", index: 99 }] },
    { ...f.selection, selectedPlaces: null },
  ])
    expect(await session.reselect(selection as ItinerarySelection)).toEqual({
      kind: "rejected",
      reason: "invalid-selection",
    });
  expect(session.snapshot()).toEqual(before);
  expect(generate).not.toHaveBeenCalled();
  const unbound = createFollowUpSession(f.seed, { maxCalls: 1, generate });
  expect(await unbound.reselect(f.selection)).toEqual({
    kind: "rejected",
    reason: "source-unavailable",
  });
});

it("rejects a seed whose resolved place data does not match the bound collection", () => {
  const f = prepareReselectionFixture("reselection-add");
  f.seed.selectedPlaces[0].place.description = "Different source content";
  expect(() =>
    createFollowUpSession(f.seed, { maxCalls: 1, generate: vi.fn(), selectionSource: f.source }),
  ).toThrow("bound source");
});

it("keeps omission and deselection as prompt policy, not output rejection gates", async () => {
  const f = prepareReselectionFixture("reselection-disjoint");
  const output = structuredClone(f.output);
  output.itinerary!.days[0].activities = {
    morning: ["Rest near Kyoto Station."],
    afternoon: [],
    evening: [],
  };
  output.itinerary!.days[0].additional_remarks = [];
  const generate = vi.fn().mockResolvedValue(output);
  const session = createFollowUpSession(f.seed, {
    maxCalls: 1,
    generate,
    selectionSource: f.source,
  });
  expect((await session.reselect(f.selection)).kind).toBe("response");
  expect(generate).toHaveBeenCalledOnce();
  // The disjoint fixture may still suggest a deselected market; it is not a ban.
  expect(f.output.itinerary!.days[0].food.others[0]).toContain("Nishiki");
});

it("isolates caller/provider mutations, source catalogue and exposed snapshots", async () => {
  const f = prepareReselectionFixture("reselection-disjoint"),
    expected = structuredClone(f.input.selectedPlaces);
  const generate = vi.fn(async (input: ItineraryFollowUpInput) => {
    input.selectedPlaces![0].place.description = "mutated";
    input.itinerary!.days = [];
    return f.output;
  });
  const session = createFollowUpSession(f.seed, {
    maxCalls: 1,
    generate,
    selectionSource: f.source,
  });
  f.source.recommendations.categories.nature_and_scenery[0].description = "external mutation";
  session.snapshot().selectedPlaces[0].place.description = "snapshot mutation";
  await session.reselect(f.selection);
  expect(session.snapshot().selectedPlaces).toEqual(expected);
  expect(f.seed.itinerary.days).toHaveLength(2);
});

it("applies shared busy/closed guards to both actions and rejects late results", async () => {
  const f = prepareReselectionFixture("reselection-disjoint");
  let finish!: (value: typeof f.output) => void;
  const generate = vi.fn(
    () =>
      new Promise<typeof f.output>((resolve) => {
        finish = resolve;
      }),
  );
  const session = createFollowUpSession(f.seed, {
    maxCalls: 2,
    generate,
    selectionSource: f.source,
  });
  const before = session.snapshot(),
    pending = session.reselect(f.selection);
  expect(await session.submit("A question")).toEqual({ kind: "rejected", reason: "busy" });
  expect(await session.reselect(f.selection)).toEqual({ kind: "rejected", reason: "busy" });
  session.close();
  finish(f.output);
  expect(await pending).toEqual({ kind: "rejected", reason: "closed" });
  expect(session.snapshot()).toEqual({ ...before, attempts: 1, remainingCalls: 1, closed: true });
});

it("rejects oversized reselection context without dropping history or consuming a call", async () => {
  const f = prepareReselectionFixture("reselection-disjoint");
  f.seed.conversation.push({ role: "user", text: "x".repeat(70_000) });
  const generate = vi.fn(),
    session = createFollowUpSession(f.seed, { maxCalls: 1, generate, selectionSource: f.source });
  const before = session.snapshot();
  expect(await session.reselect(f.selection)).toEqual({ kind: "failed", code: "context-limit" });
  expect(session.snapshot()).toEqual(before);
  expect(generate).not.toHaveBeenCalled();
});
