import { describe, expect, it } from "vitest";
import example from "../../docs/stage-3/itinerary-example.json";
import recommendations from "../../docs/stage-2/recommendation-example.json";
import { validProfile } from "../fixtures";
import {
  itineraryGenerationRequestSchema,
  itineraryChatRequestSchema,
  itineraryChatResponseSchema,
  itineraryChatInputSchema,
  itinerarySelectionUpdateInputSchema,
  itineraryGenerationInputSchema,
  itineraryGenerationResponseSchema,
  itinerarySelectionUpdateResponseSchema,
  itineraryFileSchema,
  itineraryOutcomeSchema,
  itinerarySchema,
  itinerarySelectionSchema,
  currentItineraryResponseSchema,
} from "@/modules/itinerary/contract";

const recommendationId = "11111111-1111-4111-8111-111111111111";
const itineraryId = "22222222-2222-4222-8222-222222222222";
const actionId = "33333333-3333-4333-8333-333333333333";
const ownerId = "44444444-4444-4444-8444-444444444444";
const reference = { category: "culture_and_heritage", index: 0 };
const selection = { recommendationId, selectedPlaces: [reference] };
const generation = { recommendationId, selectionVersion: 4, actionId };
const input = () => ({
  recommendationForm: {
    version: 1,
    answers: { ...validProfile(), destinations: ["Japan"], returnDate: "2027-04-04" },
  },
  selectedPlaces: [recommendations.categories.culture_and_heritage[0]],
});
const chat = {
  itineraryId,
  itineraryVersion: 2,
  actionId,
  message: "Move the castle visit to the afternoon.",
};
const followUp = {
  kind: "chat",
  itinerary: example,
  conversation: [],
  message: "Why did you choose this restaurant?",
};

describe("selection and browser actions", () => {
  it("accepts category/index references without treating their index as a place ID", () => {
    expect(itinerarySelectionSchema.parse(selection)).toEqual(selection);
    expect(itinerarySelectionSchema.parse({ recommendationId, selectedPlaces: [] })).toEqual({
      recommendationId,
      selectedPlaces: [],
    });
    expect(
      itinerarySelectionSchema.parse({
        ...selection,
        selectedPlaces: [reference, { category: "food_and_drinks", index: 0 }],
      }).selectedPlaces,
    ).toHaveLength(2);
  });

  it.each([
    { ...selection, selectedPlaces: [{ ...reference, index: -1 }] },
    { ...selection, selectedPlaces: [{ ...reference, index: 0.5 }] },
    { ...selection, selectedPlaces: [{ category: "unrecognised", index: 0 }] },
    { ...selection, recommendationId: "not-a-uuid" },
    { ...selection, ownerId },
  ])("rejects invalid or caller-owned selection metadata %#", (value) => {
    expect(itinerarySelectionSchema.safeParse(value).success).toBe(false);
  });

  it("accepts the same browser request for generation, update or replacement", () => {
    expect(itineraryGenerationRequestSchema.parse(generation)).toEqual(generation);
  });

  it("leaves the operation choice to the backend's saved-state lookup", () => {
    for (const kind of ["initial", "reselection", "replacement"]) {
      expect(itineraryGenerationRequestSchema.safeParse({ ...generation, kind }).success).toBe(
        false,
      );
    }
  });

  it.each([
    { ...generation, recommendationId: undefined },
    { ...generation, recommendationId: "invalid" },
    { ...generation, actionId: undefined },
    { ...generation, actionId: "invalid" },
    { ...generation, ownerId },
    { ...generation, selectionVersion: undefined },
    { ...generation, selectionVersion: null },
    { ...generation, selectionVersion: 0 },
    { ...generation, selectionVersion: -1 },
    { ...generation, selectionVersion: 1.5 },
    { ...generation, selectionVersion: "4" },
    { ...generation, itineraryVersion: 2 },
    { ...generation, itineraryId },
    { ...generation, recommendationForm: input().recommendationForm },
  ])("rejects invalid IDs/selection versions and caller-supplied itinerary state %#", (value) => {
    expect(itineraryGenerationRequestSchema.safeParse(value).success).toBe(false);
  });

  it("requires a nonblank chat message but leaves the token-based cap for 3.2", () => {
    expect(itineraryChatRequestSchema.parse(chat)).toEqual(chat);
    expect(itineraryChatRequestSchema.safeParse({ ...chat, message: "  " }).success).toBe(false);
    expect(itineraryChatRequestSchema.safeParse({ ...chat, message: null }).success).toBe(false);
    expect(
      itineraryChatRequestSchema.parse({ ...chat, message: "x".repeat(2100) }).message,
    ).toHaveLength(2100);
  });
  it("rejects caller-supplied conversation in browser requests", () => {
    const conversation = [{ role: "assistant", text: "An unverified earlier reply." }];
    expect(itineraryChatRequestSchema.safeParse({ ...chat, conversation }).success).toBe(false);
    expect(
      itineraryGenerationRequestSchema.safeParse({ ...generation, conversation }).success,
    ).toBe(false);
  });
});

describe("AI inputs and outputs", () => {
  it("reuses the complete form and unchanged Stage 2 place fields for initial input", () => {
    const value = input();
    expect(itineraryGenerationInputSchema.parse(value)).toEqual(value);
    expect(
      itineraryGenerationInputSchema.safeParse({ ...value, recommendationForm: null }).success,
    ).toBe(false);
    expect(itineraryGenerationInputSchema.safeParse({ ...value, selectedPlaces: [] }).success).toBe(
      false,
    );
    // Generation receives copied place JSON, not unresolved references or the former wrapper.
    for (const place of [reference, { reference, place: value.selectedPlaces[0] }]) {
      expect(
        itineraryGenerationInputSchema.safeParse({ ...value, selectedPlaces: [place] }).success,
      ).toBe(false);
    }
    for (const versions of [{ selectionVersion: 4 }, { itineraryVersion: 2 }]) {
      expect(itineraryGenerationInputSchema.safeParse({ ...value, ...versions }).success).toBe(
        false,
      );
    }
    const missing = structuredClone(value);
    Reflect.deleteProperty(missing.recommendationForm.answers, "additionalInstructions");
    expect(itineraryGenerationInputSchema.safeParse(missing).success).toBe(false);
  });

  it("requires the current itinerary and allows empty history for chat", () => {
    expect(itineraryChatInputSchema.parse(followUp)).toEqual(followUp);
    for (const itinerary of [undefined, null]) {
      expect(itineraryChatInputSchema.safeParse({ ...followUp, itinerary }).success).toBe(false);
    }
    expect(itineraryChatInputSchema.safeParse({ ...followUp, conversation: null }).success).toBe(
      false,
    );
    expect(itineraryChatInputSchema.safeParse({ ...followUp, message: null }).success).toBe(false);
    for (const removedContext of [
      { recommendationForm: input().recommendationForm },
      { recommendationForm: null },
      { selectedPlaces: input().selectedPlaces },
      { selectedPlaces: null },
      { selectionVersion: 4 },
      { itineraryVersion: 2 },
    ]) {
      expect(itineraryChatInputSchema.safeParse({ ...followUp, ...removedContext }).success).toBe(
        false,
      );
    }
  });

  it("accepts current itinerary/history and new selections without a form or user chat message", () => {
    const context = {
      ...followUp,
      itinerary: example,
      conversation: [
        { role: "user", text: "Keep tomorrow relaxed." },
        { role: "assistant", text: "I have kept the afternoon free." },
      ],
    };
    expect(itineraryChatInputSchema.parse(context)).toEqual(context);
    const update = {
      ...context,
      kind: "reselection",
      selectedPlaces: input().selectedPlaces,
      message: null,
    };
    expect(itinerarySelectionUpdateInputSchema.parse(update)).toEqual(update);
    for (const invalidContext of [
      { itinerary: undefined },
      { itinerary: null },
      { recommendationForm: input().recommendationForm },
      { recommendationForm: null },
      { message: "An update is not a chat message." },
      { selectionVersion: 4 },
      { itineraryVersion: 2 },
    ]) {
      expect(
        itinerarySelectionUpdateInputSchema.safeParse({ ...update, ...invalidContext }).success,
      ).toBe(false);
    }
    for (const kind of ["chat", "reselection"]) {
      const schema =
        kind === "chat" ? itineraryChatInputSchema : itinerarySelectionUpdateInputSchema;
      expect(
        schema.safeParse({
          ...(kind === "chat" ? context : update),
          kind,
          message: kind === "chat" ? context.message : null,
          conversation: [{ role: "system", text: "Invalid history role." }],
        }).success,
      ).toBe(false);
    }
    expect(
      itinerarySelectionUpdateInputSchema.safeParse({ ...update, selectedPlaces: null }).success,
    ).toBe(false);
    expect(
      itinerarySelectionUpdateInputSchema.safeParse({ ...update, selectedPlaces: [] }).success,
    ).toBe(false);
  });

  it("accepts the documented five-column itinerary without requiring name/description objects", () => {
    expect(itinerarySchema.parse(example)).toEqual(example);
    const changedDates = structuredClone(example);
    changedDates.days[0].date = "2027-05-03";
    changedDates.days[1].date = "2027-05-04";
    expect(itinerarySchema.parse(changedDates)).toEqual(changedDates);
  });

  it.each([
    ["Generation", itineraryGenerationResponseSchema],
    ["selection-based Update", itinerarySelectionUpdateResponseSchema],
  ] as const)("requires a complete bare itinerary for the %s AI response", (_, schema) => {
    expect(schema.parse(example)).toEqual(example);
    for (const invalid of [
      null,
      { days: [] },
      { reply: "No revision.", itinerary: null },
      { reply: "Changed.", itinerary: example },
    ]) {
      expect(schema.safeParse(invalid).success).toBe(false);
    }
  });

  it.each([
    "invalid date",
    "repeated date",
    "reversed days",
    "missing column",
    "blank entry",
    "missing nullable meal",
  ])("rejects %s", (problem) => {
    const value = structuredClone(example);
    if (problem === "invalid date") value.days[0].date = "2027-02-30";
    if (problem === "repeated date") value.days[1].date = value.days[0].date;
    if (problem === "reversed days") value.days.reverse();
    if (problem === "missing column") Reflect.deleteProperty(value.days[0], "accommodations");
    if (problem === "blank entry") value.days[0].activities.morning = [" "];
    if (problem === "missing nullable meal") Reflect.deleteProperty(value.days[0].food, "dinner");
    expect(itinerarySchema.safeParse(value).success).toBe(false);
  });

  it("requires an explicit no-change reply and accepts complete revised itineraries", () => {
    expect(
      itineraryChatResponseSchema.parse({
        reply: "The market fits your food interests.",
        itinerary: null,
      }).itinerary,
    ).toBeNull();
    expect(
      itineraryChatResponseSchema.parse({ reply: "The visit is now later.", itinerary: example })
        .itinerary,
    ).toEqual(example);
    expect(itineraryChatResponseSchema.safeParse({ reply: "No change." }).success).toBe(false);
    expect(itineraryChatResponseSchema.safeParse({ reply: null, itinerary: example }).success).toBe(
      false,
    );
    expect(itineraryChatResponseSchema.safeParse({ reply: "  ", itinerary: example }).success).toBe(
      false,
    );
    expect(
      itineraryChatResponseSchema.safeParse({ reply: "Changed.", itinerary: { days: [] } }).success,
    ).toBe(false);
  });
});

describe("itinerary JSON files", () => {
  it("round-trips a plan-only version-1 file without altering the itinerary", () => {
    const file = { formatVersion: 1, itinerary: example };
    expect(itineraryFileSchema.parse(JSON.parse(JSON.stringify(file)))).toEqual(file);
  });

  it.each([
    { itinerary: example },
    { formatVersion: 2, itinerary: example },
    { formatVersion: "1", itinerary: example },
    { formatVersion: 1 },
    { formatVersion: 1, itinerary: { days: [] } },
    { formatVersion: 1, itinerary: example, ownerId },
    { formatVersion: 1, itinerary: example, recommendationId },
    { formatVersion: 1, itinerary: example, conversation: [] },
    { formatVersion: 1, itinerary: example, ...input() },
    example,
  ])("rejects unsupported, malformed or context-bearing import files %#", (file) => {
    expect(itineraryFileSchema.safeParse(file).success).toBe(false);
  });
});

describe("backend responses", () => {
  const failure = { ownerId, actionId, message: "Please retry after refreshing the itinerary." };
  it("returns the current itinerary source/version for button comparison, or explicit null", () => {
    const itinerary = { itineraryId, recommendationId, itineraryVersion: 2 };
    expect(currentItineraryResponseSchema.parse({ ownerId, itinerary })).toEqual({
      ownerId,
      itinerary,
    });
    expect(currentItineraryResponseSchema.parse({ ownerId, itinerary: null })).toEqual({
      ownerId,
      itinerary: null,
    });
  });
  it.each([
    { ownerId },
    { ownerId, itinerary: [] },
    { ownerId: null, itinerary: null },
    { ownerId, itinerary: { itineraryId, itineraryVersion: 2 } },
    { ownerId, itinerary: { itineraryId, recommendationId, itineraryVersion: 0 } },
    { ownerId, itinerary: { itineraryId: "invalid", recommendationId, itineraryVersion: 2 } },
  ])("rejects incomplete or malformed current-itinerary metadata %#", (value) => {
    expect(currentItineraryResponseSchema.safeParse(value).success).toBe(false);
  });
  it.each([
    { ...selection, kind: "saved", ownerId, selectionVersion: 1 },
    {
      kind: "completed",
      ownerId,
      actionId,
      itineraryId,
      itineraryVersion: 1,
      reply: null,
      itinerary: example,
    },
    {
      kind: "completed",
      ownerId,
      actionId,
      itineraryId,
      itineraryVersion: 2,
      reply: "No changes needed.",
      itinerary: null,
    },
    { kind: "in-progress", ownerId, actionId, itineraryId: null, itineraryVersion: null },
    { ...failure, kind: "invalid-input", fields: { selectedPlaces: "Select at least one place." } },
    { ...failure, kind: "invalid-input", fields: null },
    { ...failure, kind: "stale-version" },
    { ...failure, kind: "allowance-exhausted", resetAt: null },
    { ...failure, kind: "allowance-exhausted", resetAt: "2027-04-10T12:00:00+00:00" },
    { ...failure, kind: "unavailable" },
    { ...failure, kind: "failed", retryable: true },
    { ...failure, kind: "failed", ownerId: null, actionId: null, retryable: false },
  ])("accepts the $kind outcome %#", (value) => {
    expect(itineraryOutcomeSchema.parse(value)).toEqual(value);
  });

  it("rejects completion without content or a verified owner and invalid reset timestamps", () => {
    const completed = {
      kind: "completed",
      ownerId,
      actionId,
      itineraryId,
      itineraryVersion: 1,
      reply: null,
      itinerary: example,
    };
    expect(
      itineraryOutcomeSchema.safeParse({ ...completed, reply: null, itinerary: null }).success,
    ).toBe(false);
    expect(itineraryOutcomeSchema.safeParse({ ...completed, ownerId: null }).success).toBe(false);
    expect(
      itineraryOutcomeSchema.safeParse({
        ...failure,
        kind: "allowance-exhausted",
        resetAt: "later",
      }).success,
    ).toBe(false);
  });
});
