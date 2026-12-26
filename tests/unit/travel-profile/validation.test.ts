import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import example from "../../../docs/stage-1/personalisation-example.json";
import {
  draftProfileSchema,
  interestsSchema,
  persistedDraftSchema,
  recoveryDraftSchema,
  profileSchema,
  savedProfileSchema,
  submissionSchema,
  tripDetailsSchema,
} from "@/modules/travel-profile/contract";
import { defaultProfile, formatDate, tripDuration } from "@/modules/travel-profile/travel-options";
import {
  confirmedProfile,
  profileId,
  sessionId,
  validProfile,
  unfinishedDraft,
  userId,
} from "../../fixtures";

describe("travel profile validation", () => {
  it("restores older drafts without an unlocked-step field", () => {
    const old = unfinishedDraft(validProfile(), null, null, 2);
    Reflect.deleteProperty(old, "furthestStep");
    expect(recoveryDraftSchema.parse(old).furthestStep).toBe(2);
  });
  it("preserves unlocked progress ahead of the current section", () => {
    const draft = unfinishedDraft(validProfile(), null, null, 0, 3);
    expect(recoveryDraftSchema.parse(draft)).toMatchObject({ step: 0, furthestStep: 3 });
    expect(recoveryDraftSchema.parse({ ...draft, step: 4 }).furthestStep).toBe(4);
  });
  it.each([-1, 5, 1.5])("rejects invalid unlocked progress %s", (furthestStep) => {
    expect(recoveryDraftSchema.safeParse({ ...unfinishedDraft(), furthestStep }).success).toBe(
      false,
    );
  });
  it("validates owner-bound recovery metadata without treating legacy IDs as ownership", () => {
    const saved = confirmedProfile();
    const baseline = { id: saved.id, createdAt: saved.createdAt, updatedAt: saved.updatedAt };
    expect(recoveryDraftSchema.safeParse(unfinishedDraft()).success).toBe(true);
    expect(
      recoveryDraftSchema.safeParse(unfinishedDraft(validProfile(), userId, baseline)).success,
    ).toBe(true);
    expect(
      recoveryDraftSchema.safeParse(unfinishedDraft(validProfile(), sessionId, baseline)).success,
    ).toBe(false);
    expect(recoveryDraftSchema.safeParse({ ...unfinishedDraft(), ownerId: userId }).success).toBe(
      false,
    );
    expect(
      recoveryDraftSchema.safeParse({ ...unfinishedDraft(), revision: "invalid" }).success,
    ).toBe(false);
  });
  it("keeps the documented complete request valid and its Markdown example in sync", () => {
    expect(submissionSchema.safeParse(example).success).toBe(true);
    expect(Object.keys(example.profile).sort()).toEqual(Object.keys(defaultProfile).sort());
    const markdown = readFileSync("docs/stage-1/personalisation-inputs.md", "utf8");
    const dictionary = markdown.split("## Calculated, technical and future inferred values")[0];
    const numbers = [...dictionary.matchAll(/^\|\s+(\d+)\s+\|/gm)].map((match) => Number(match[1]));
    expect(numbers).toEqual(Array.from({ length: 29 }, (_, index) => index + 1));
    const json = markdown.match(/```json\r?\n([\s\S]*?)\r?\n```/);
    expect(json).not.toBeNull();
    expect(JSON.parse(json![1])).toEqual(example);
  });
  it.each(["2026-12-01T01:00:00.000Z", "2026-12-01T01:00:00.123456+00:00"])(
    "accepts saved timestamps in database and UTC formats: %s",
    (createdAt) => {
      expect(
        savedProfileSchema.safeParse({ ...confirmedProfile(), createdAt, updatedAt: createdAt })
          .success,
      ).toBe(true);
    },
  );
  it("accepts a complete profile and trims free text", () => {
    expect(
      profileSchema.parse({ ...validProfile(), startingLocation: " Kyoto " }).startingLocation,
    ).toBe("Kyoto");
  });
  it("accepts incomplete drafts but rejects incomplete submissions", () => {
    expect(draftProfileSchema.safeParse(defaultProfile).success).toBe(true);
    expect(profileSchema.safeParse(defaultProfile).success).toBe(false);
  });
  it("requires a nonblank trip name and distinct catalogue countries", () => {
    for (const tripName of [undefined, null, "", " \t\n"]) {
      expect(profileSchema.safeParse({ ...validProfile(), tripName }).success).toBe(false);
    }
    expect(profileSchema.parse({ ...validProfile(), tripName: " Holiday " }).tripName).toBe(
      "Holiday",
    );
    for (const destinations of [["Kyoto, Japan"], ["Invented"], ["Japan", "Japan"]]) {
      expect(profileSchema.safeParse({ ...validProfile(), destinations }).success).toBe(false);
    }
  });
  it("preserves older draft answers while requiring page-one corrections before submission", () => {
    const old: Partial<ReturnType<typeof validProfile>> = validProfile();
    delete old.tripName;
    const parsed = draftProfileSchema.parse({ ...old, destinations: ["Kyoto, Japan"] });
    expect(parsed.tripName).toBe("");
    expect(parsed.destinations).toEqual(["Kyoto, Japan"]);
    expect(profileSchema.safeParse(parsed).success).toBe(false);
  });
  it.each(["2027-04-03", "2027-04-01", "2027-02-30", "", "not-a-date"])(
    "rejects invalid return date %s",
    (returnDate) => {
      expect(tripDetailsSchema.safeParse({ ...validProfile(), returnDate }).success).toBe(false);
    },
  );
  it("requires destinations and both endpoints", () => {
    const result = tripDetailsSchema.safeParse({
      ...validProfile(),
      destinations: [],
      startingLocation: " ",
      endingLocation: "",
    });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.issues.map((issue) => issue.path[0])).toEqual(
        expect.arrayContaining(["destinations", "startingLocation", "endingLocation"]),
      );
  });
  it.each([0, 51, 1.5])("rejects invalid traveller count %s", (travellers) => {
    expect(tripDetailsSchema.safeParse({ ...validProfile(), travellers }).success).toBe(false);
  });
  it("requires solo trips to have one traveller", () => {
    expect(tripDetailsSchema.safeParse({ ...validProfile(), companions: "solo" }).success).toBe(
      false,
    );
    expect(
      tripDetailsSchema.safeParse({ ...validProfile(), companions: "solo", travellers: 1 }).success,
    ).toBe(true);
  });
  it.each(
    [[], ["nature"], ["nature", "nature", "food"], ["nature", "food", "bogus"]].map(
      (topInterests) => ({ topInterests }),
    ),
  )("requires three unique known favourite interests: $topInterests", ({ topInterests }) => {
    expect(interestsSchema.safeParse({ ...validProfile(), topInterests }).success).toBe(false);
  });
  it.each([-1, 11, 5.5])("rejects interest scores outside integer 0–10: %s", (nature) => {
    const p = validProfile();
    expect(profileSchema.safeParse({ ...p, interests: { ...p.interests, nature } }).success).toBe(
      false,
    );
  });
  it("rejects oversized notes and invalid enums", () => {
    expect(
      profileSchema.safeParse({ ...validProfile(), styleNotes: "a".repeat(2001), budget: "free" })
        .success,
    ).toBe(false);
  });
  it("validates restored IDs, draft shape and step bounds", () => {
    expect(
      persistedDraftSchema.safeParse({
        version: 1,
        profileId,
        sessionId,
        profile: defaultProfile,
        step: 0,
      }).success,
    ).toBe(true);
    expect(
      persistedDraftSchema.safeParse({
        version: 1,
        profileId: "bad",
        sessionId,
        profile: {},
        step: 8,
      }).success,
    ).toBe(false);
  });
  it("calculates duration consistently across daylight-saving boundaries", () => {
    expect(tripDuration("2027-03-27", "2027-03-29")).toEqual({ days: 3, nights: 2 });
    expect(tripDuration("2027-04-03", "2027-04-03")).toBeNull();
    expect(tripDuration("", "")).toBeNull();
    expect(formatDate("2027-04-03")).toBe("3 Apr 2027");
    expect(formatDate("corrupt")).toBe("Not set yet");
  });
});
