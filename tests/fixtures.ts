import { defaultProfile } from "../src/modules/travel-profile/travel-options";
import type { SavedProfile, TravelProfile } from "../src/modules/travel-profile/contract";

export function validProfile(): TravelProfile {
  return {
    ...structuredClone(defaultProfile),
    destinations: ["Kyoto, Japan", "Osaka, Japan"],
    departureDate: "2027-04-03",
    returnDate: "2027-04-10",
    startingLocation: "Kyoto",
    endingLocation: "Osaka",
    topInterests: ["nature", "culture", "food"],
  };
}
export const profileId = "ae342f08-5af8-4c45-a4b9-632aa5e2a06d";
export const sessionId = "bf552f08-5af8-4c45-a4b9-632aa5e2a06d";
export const userId = "cf552f08-5af8-4c45-a4b9-632aa5e2a06d";

export function confirmedProfile(answers = validProfile(), id = profileId): SavedProfile {
  return { id, createdAt: "2026-12-03T01:00:00Z", updatedAt: "2026-12-03T02:00:00Z", answers };
}
