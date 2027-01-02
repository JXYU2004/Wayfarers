import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import v1Run from "../../docs/stage-3/experiments/runs/2027-01-02T061943Z-baseline/run.json" with { type: "json" };
import v1Diagnostics from "../../docs/stage-3/experiments/runs/2027-01-02T061943Z-baseline/diagnostics.json" with { type: "json" };
import v2Run from "../../docs/stage-3/experiments/runs/20270102T065316978Z-baseline-v2/run.json" with { type: "json" };
import v2Diagnostics from "../../docs/stage-3/experiments/runs/20270102T065316978Z-baseline-v2/diagnostics.json" with { type: "json" };
import v3Run from "../../docs/stage-3/experiments/runs/20270102T070913443Z-baseline-v3/run.json" with { type: "json" };
import v3Diagnostics from "../../docs/stage-3/experiments/runs/20270102T070913443Z-baseline-v3/diagnostics.json" with { type: "json" };
import v4Run from "../../docs/stage-3/experiments/runs/20270102T072020829Z-baseline-v4/run.json" with { type: "json" };
import v4Diagnostics from "../../docs/stage-3/experiments/runs/20270102T072020829Z-baseline-v4/diagnostics.json" with { type: "json" };
import { prepareItineraryFixture } from "../../scripts/itinerary-fixture";
import { itineraryExperimentCases } from "../../scripts/itinerary-test";
import { itineraryGenerationInputSchema, itinerarySchema } from "@/modules/itinerary/contract";
import {
  getInitialItineraryPrompt,
  initialItineraryPrompt,
  INITIAL_ITINERARY_PROMPT_VERSION,
  type InitialItineraryPromptId,
} from "@/modules/itinerary/prompt";
import {
  measureInitialItineraryRequest,
  prepareInitialItineraryRequest,
} from "@/modules/itinerary/request";

function fixture(name: keyof typeof itineraryExperimentCases) {
  return JSON.parse(
    readFileSync(new URL("../../" + itineraryExperimentCases[name], import.meta.url), "utf8"),
  );
}

// Recorded runs used reference/place wrappers. Reconstruct that historical payload only
// for its archived measurements; current provider inputs remain plain place JSON.
function recordedBaselineRequest(prompt: InitialItineraryPromptId = "v1") {
  const source = fixture("baseline");
  const { input } = prepareItineraryFixture(source);
  return {
    ...prepareInitialItineraryRequest(input, prompt),
    input: JSON.stringify({
      ...input,
      selectedPlaces: input.selectedPlaces.map((place, index) => ({
        reference: source.selection.selectedPlaces[index],
        place,
      })),
    }),
  };
}

describe("versioned initial prompt review fixtures", () => {
  it("preserves the exact v1 source and default request measured in the authorised baseline", () => {
    const source = readFileSync(
      new URL("../../src/modules/itinerary/prompts/initial-v1.ts", import.meta.url),
    );
    expect(createHash("sha256").update(source).digest("hex")).toBe(
      v1Run.sourceHashes["src/modules/itinerary/prompt.ts"],
    );
    expect(INITIAL_ITINERARY_PROMPT_VERSION).toBe("initial-itinerary-v1");
    expect(getInitialItineraryPrompt().instructions).toBe(initialItineraryPrompt);
    expect(measureInitialItineraryRequest(recordedBaselineRequest())).toEqual(
      v1Diagnostics.inputSize,
    );
  });

  it("preserves the exact v2 source and request measured in its authorised baseline", () => {
    const source = readFileSync(
      new URL("../../src/modules/itinerary/prompts/initial-v2.ts", import.meta.url),
    );
    expect(createHash("sha256").update(source).digest("hex")).toBe(
      v2Run.sourceHashes["src/modules/itinerary/prompts/initial-v2.ts"],
    );
    expect(measureInitialItineraryRequest(recordedBaselineRequest("v2"))).toEqual(
      v2Diagnostics.inputSize,
    );
  });

  it("preserves the exact v3 source and request measured in its authorised baseline", () => {
    const source = readFileSync(
      new URL("../../src/modules/itinerary/prompts/initial-v3.ts", import.meta.url),
    );
    expect(createHash("sha256").update(source).digest("hex")).toBe(
      v3Run.sourceHashes["src/modules/itinerary/prompts/initial-v3.ts"],
    );
    expect(measureInitialItineraryRequest(recordedBaselineRequest("v3"))).toEqual(
      v3Diagnostics.inputSize,
    );
  });

  it("preserves the exact v4 source and request measured in its authorised baseline", () => {
    const source = readFileSync(
      new URL("../../src/modules/itinerary/prompts/initial-v4.ts", import.meta.url),
    );
    expect(createHash("sha256").update(source).digest("hex")).toBe(
      v4Run.sourceHashes["src/modules/itinerary/prompts/initial-v4.ts"],
    );
    expect(measureInitialItineraryRequest(recordedBaselineRequest("v4"))).toEqual(
      v4Diagnostics.inputSize,
    );
  });

  it.each(["v2", "v3", "v4", "v5"] as const)(
    "changes only system instructions when %s is explicitly selected",
    (prompt) => {
      const { input } = prepareItineraryFixture(fixture("baseline"));
      const v1 = prepareInitialItineraryRequest(input, "v1");
      const candidate = prepareInitialItineraryRequest(input, prompt);
      expect(candidate.input).toBe(v1.input);
      expect(candidate.instructions).not.toBe(v1.instructions);
      expect(candidate.instructions).toBe(getInitialItineraryPrompt(prompt).instructions);
      for (const previous of ["v1", "v2", "v3", "v4"] as const)
        if (prompt !== previous)
          expect(candidate.instructions).not.toBe(getInitialItineraryPrompt(previous).instructions);
      expect(() => getInitialItineraryPrompt("unknown" as "v2")).toThrow();
    },
  );

  for (const name of Object.keys(
    itineraryExperimentCases,
  ) as (keyof typeof itineraryExperimentCases)[]) {
    it.each(["v1", "v2", "v3", "v4", "v5"] as const)(
      `${name} preserves its original complete form with %s`,
      (prompt) => {
        const source = fixture(name);
        const { input, output } = prepareItineraryFixture(source);
        const request = prepareInitialItineraryRequest(input, prompt);
        expect(itineraryGenerationInputSchema.parse(JSON.parse(request.input))).toEqual(input);
        expect(input.recommendationForm).toEqual(source.source.recommendationForm);
        expect(input.recommendationForm.answers.styleNotes.trim().length).toBeGreaterThan(0);
        expect(
          input.recommendationForm.answers.additionalInstructions.trim().length,
        ).toBeGreaterThan(0);
        expect(itinerarySchema.parse(output)).toEqual(output);
        const profile = input.recommendationForm.answers;
        const start = Date.parse(profile.departureDate + "T00:00:00Z");
        const length = (Date.parse(profile.returnDate + "T00:00:00Z") - start) / 86400000 + 1;
        // These are hand-authored fixture-coherence checks, not new provider gates.
        expect(output.days.map((day) => day.date)).toEqual(
          Array.from({ length }, (_, index) =>
            new Date(start + index * 86400000).toISOString().slice(0, 10),
          ),
        );
      },
    );
  }

  it("allows overloaded sample selections to have omissions without a required explanation", () => {
    const value = fixture("dispersed-selection");
    const original = prepareItineraryFixture(value);
    expect(original.input.selectedPlaces.length).toBe(6);
    value.output.days = [
      {
        ...value.output.days[0],
        activities: { morning: [], afternoon: [], evening: [] },
        food: { breakfast: null, lunch: null, dinner: null, others: [] },
        accommodations: [],
        additional_remarks: [],
      },
    ];
    expect(prepareItineraryFixture(value).output.days).toHaveLength(1);
  });

  it("keeps the two city-specific museum occurrences despite identical short names", () => {
    const { input } = prepareItineraryFixture(fixture("sparse-repeated-names"));
    const [tokyo, kyoto] = input.selectedPlaces;
    expect(tokyo.place_name).toBe(kyoto.place_name);
    expect(tokyo).not.toEqual(kyoto);
    expect(tokyo.description).toContain("Tokyo National Museum");
    expect(kyoto.description).toContain("Kyoto National Museum");
    expect(input.selectedPlaces).toHaveLength(2);
  });
});
