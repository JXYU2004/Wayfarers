import { describe, expect, it } from "vitest";
import example from "../../docs/stage-3/itinerary-example.json";
import recommendations from "../../docs/stage-2/recommendation-example.json";
import { validProfile } from "../fixtures";
import {
  itineraryActionRequestSchema,
  itineraryChatRequestSchema,
  itineraryChatResponseSchema,
  itineraryFollowUpInputSchema,
  itineraryGenerationInputSchema,
  itineraryOutcomeSchema,
  itinerarySchema,
  itinerarySelectionSchema,
} from "@/modules/itinerary/contract";

const recommendationId = "11111111-1111-4111-8111-111111111111";
const itineraryId = "22222222-2222-4222-8222-222222222222";
const actionId = "33333333-3333-4333-8333-333333333333";
const ownerId = "44444444-4444-4444-8444-444444444444";
const reference = { category: "culture_and_heritage", index: 0 };
const selection = { recommendationId, selectedPlaces: [reference] };
const initial = { kind: "initial", recommendationId, selectionVersion: 1, actionId };
const reselection = {
  kind: "reselection",
  itineraryId,
  versionNumber: 2,
  selectionVersion: 3,
  actionId,
};
const input = () => ({
  recommendationForm: {
    version: 1,
    answers: { ...validProfile(), destinations: ["Japan"], returnDate: "2027-04-04" },
  },
  selectedPlaces: [{ reference, place: recommendations.categories.culture_and_heritage[0] }],
});
const chat = {
  itineraryId,
  versionNumber: 2,
  actionId,
  message: "Move the castle visit to the afternoon.",
};
const followUp = {
  kind: "chat",
  recommendationForm: null,
  selectedPlaces: null,
  itinerary: null,
  conversation: [],
  message: "Why did you choose this restaurant?",
};

describe("selection and browser actions", () => {
  it("accepts category/index references without treating their index as a place ID", () => {
    expect(itinerarySelectionSchema.parse(selection)).toEqual(selection);
    expect(
      itinerarySelectionSchema.parse({
        ...selection,
        selectedPlaces: [reference, { category: "food_and_drinks", index: 0 }],
      }).selectedPlaces,
    ).toHaveLength(2);
  });

  it.each([
    { ...selection, selectedPlaces: [] },
    { ...selection, selectedPlaces: [{ ...reference, index: -1 }] },
    { ...selection, selectedPlaces: [{ ...reference, index: 0.5 }] },
    { ...selection, selectedPlaces: [{ category: "unrecognised", index: 0 }] },
    { ...selection, recommendationId: "not-a-uuid" },
    { ...selection, ownerId },
  ])("rejects invalid or caller-owned selection metadata %#", (value) => {
    expect(itinerarySelectionSchema.safeParse(value).success).toBe(false);
  });

  it.each([initial, reselection])("accepts the $kind action", (value) => {
    expect(itineraryActionRequestSchema.parse(value)).toEqual(value);
  });

  it.each([
    { ...initial, selectionVersion: 0 },
    { ...initial, kind: "regenerate" },
    { ...reselection, versionNumber: null },
    { ...reselection, versionNumber: 1.5 },
    { ...reselection, versionNumber: undefined },
    { ...initial, recommendationForm: input().recommendationForm },
  ])("rejects unsupported actions, versions or supplied form data %#", (value) => {
    expect(itineraryActionRequestSchema.safeParse(value).success).toBe(false);
  });

  it("requires a nonblank chat message but leaves the token-based cap for 3.2", () => {
    expect(itineraryChatRequestSchema.parse(chat)).toEqual(chat);
    expect(itineraryChatRequestSchema.safeParse({ ...chat, message: "  " }).success).toBe(false);
    expect(itineraryChatRequestSchema.safeParse({ ...chat, message: null }).success).toBe(false);
    expect(
      itineraryChatRequestSchema.parse({ ...chat, message: "x".repeat(2100) }).message,
    ).toHaveLength(2100);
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
    const missing = structuredClone(value);
    Reflect.deleteProperty(missing.recommendationForm.answers, "additionalInstructions");
    expect(itineraryGenerationInputSchema.safeParse(missing).success).toBe(false);
  });

  it("accepts explicit null context and empty history while keeping the initial/chat contracts separate", () => {
    expect(itineraryFollowUpInputSchema.parse(followUp)).toEqual(followUp);
    expect(
      itineraryFollowUpInputSchema.safeParse({ ...followUp, itinerary: undefined }).success,
    ).toBe(false);
    expect(
      itineraryFollowUpInputSchema.safeParse({ ...followUp, conversation: null }).success,
    ).toBe(false);
    expect(itineraryFollowUpInputSchema.safeParse({ ...followUp, message: null }).success).toBe(
      false,
    );
  });

  it("accepts supplied context and reselection without inventing a user chat message", () => {
    const context = {
      ...followUp,
      ...input(),
      itinerary: example,
      conversation: [
        { role: "user", text: "Keep tomorrow relaxed." },
        { role: "assistant", text: "I have kept the afternoon free." },
      ],
    };
    expect(itineraryFollowUpInputSchema.parse(context)).toEqual(context);
    const update = { ...context, kind: "reselection", message: null };
    expect(itineraryFollowUpInputSchema.parse(update)).toEqual(update);
    expect(
      itineraryFollowUpInputSchema.safeParse({ ...update, selectedPlaces: null }).success,
    ).toBe(false);
    expect(itineraryFollowUpInputSchema.safeParse({ ...update, selectedPlaces: [] }).success).toBe(
      false,
    );
  });

  it("accepts the documented five-column itinerary without requiring name/description objects", () => {
    expect(itinerarySchema.parse(example)).toEqual(example);
    const changedDates = structuredClone(example);
    changedDates.days[0].date = "2027-05-03";
    changedDates.days[1].date = "2027-05-04";
    expect(itinerarySchema.parse(changedDates)).toEqual(changedDates);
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
    expect(
      itineraryChatResponseSchema.safeParse({ reply: "Changed.", itinerary: { days: [] } }).success,
    ).toBe(false);
  });
});

describe("backend responses", () => {
  const failure = { ownerId, actionId, message: "Please retry after refreshing the itinerary." };
  it.each([
    { ...selection, kind: "saved", ownerId, selectionVersion: 1 },
    {
      kind: "completed",
      ownerId,
      actionId,
      itineraryId,
      versionNumber: 1,
      reply: null,
      itinerary: example,
    },
    {
      kind: "completed",
      ownerId,
      actionId,
      itineraryId,
      versionNumber: 2,
      reply: "No changes needed.",
      itinerary: null,
    },
    { kind: "in-progress", ownerId, actionId, itineraryId: null, versionNumber: null },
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
      versionNumber: 1,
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
