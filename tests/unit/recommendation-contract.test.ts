import { expect, it } from "vitest";
import sampleRequest from "../../docs/stage-1/personalisation-example.json";
import adventureRequest from "../../docs/stage-2/profiles/japan-adventure.json";
import relaxedRequest from "../../docs/stage-2/profiles/kyoto-relaxed.json";
import singaporeRequest from "../../docs/stage-2/profiles/singapore.json";
import example from "../../docs/stage-2/recommendation-example.json";
import { recommendationResponseSchema } from "@/modules/recommendations/contract";
import { prepareRecommendationRequest } from "@/modules/recommendations/request";
import { submissionSchema } from "@/modules/travel-profile/contract";

it.each([
  ["baseline Kyoto and Osaka", sampleRequest],
  ["adventurous Kyoto and Osaka", adventureRequest],
  ["relaxed Kyoto", relaxedRequest],
  ["Singapore", singaporeRequest],
])("prepares the complete %s profile with the same fixed instructions", (_, sample) => {
  const { profile } = submissionSchema.parse(sample);
  const request = prepareRecommendationRequest(profile);

  expect(JSON.parse(request.input)).toEqual(sample);
  expect(Object.keys(JSON.parse(request.input).profile)).toHaveLength(23);
  expect(request.instructions.trim()).not.toBe("");
  const baseline = submissionSchema.parse(sampleRequest);
  expect(request.instructions).toBe(prepareRecommendationRequest(baseline.profile).instructions);
});

it("accepts the hand-authored recommendation example", () => {
  expect(recommendationResponseSchema.parse(example)).toEqual(example);
});

const categories = example.categories;
const place = categories.culture_and_heritage[0];
const withPlace = (value: unknown) => ({
  categories: { ...categories, culture_and_heritage: [value] },
});

it.each(["place_name", "tags", "description", "personalised_reason"])(
  "rejects a place missing %s",
  (field) => {
    const incomplete = { ...place };
    Reflect.deleteProperty(incomplete, field);
    expect(recommendationResponseSchema.safeParse(withPlace(incomplete)).success).toBe(false);
  },
);

it.each([
  ["missing category", { categories: { ...categories, nature_and_scenery: undefined } }],
  ["non-array category", { categories: { ...categories, nature_and_scenery: "garden" } }],
  ["non-array tags", withPlace({ ...place, tags: "History" })],
  ["blank personalised reason", withPlace({ ...place, personalised_reason: " " })],
  ["unexpected field", withPlace({ ...place, opening_hours: "always" })],
])("rejects %s", (_, response) => {
  expect(recommendationResponseSchema.safeParse(response).success).toBe(false);
});
