import { z } from "zod";
import type { FieldErrors } from "./types";
import countries from "./countries.json" with { type: "json" };

const location = z.string().trim().max(120, "Keep this under 120 characters.");
const notes = z.string().trim().max(2000, "Please keep this under 2,000 characters.");
const score = z.number().int().min(0).max(10);
const date = z
  .string()
  .refine(
    (value) =>
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
    "Choose a valid date.",
  );
export const interestKeySchema = z.enum([
  "nature",
  "adventure",
  "culture",
  "food",
  "shopping",
  "photography",
  "relaxation",
  "hiddenGems",
]);

// A structurally valid draft may be incomplete. The full schema below validates submission.
export const draftProfileSchema = z.object({
  tripName: z.string().default(""),
  destinations: z.array(location.min(1)).max(10),
  departureDate: z.string().max(10),
  returnDate: z.string().max(10),
  travellers: z.number().int().min(1).max(50),
  companions: z.enum(["solo", "friends", "family", "partner", "other"]),
  startingLocation: location,
  endingLocation: location,
  transport: z.enum(["public", "car", "combination", "undecided"]),
  interests: z.object({
    nature: score,
    adventure: score,
    culture: score,
    food: score,
    shopping: score,
    photography: score,
    relaxation: score,
    hiddenGems: score,
  }),
  topInterests: z.array(interestKeySchema).max(3),
  pace: z.enum(["relaxed", "balanced", "packed"]),
  adventureLevel: z.enum(["easy", "moderate", "adventurous"]),
  touristPreference: z.enum(["iconic", "local", "mixture"]),
  dailySchedule: z.enum(["early", "flexible", "late"]),
  freeTime: z.enum(["structured", "some", "spontaneous"]),
  styleNotes: notes,
  budget: z.enum(["budget", "midrange", "premium", "luxury", "undecided"]),
  accommodation: z.enum(["hostels", "hotels", "resorts", "flexible"]),
  dailyTravelTime: z.enum(["under1", "1to2", "2to3", "3to5", "flexible"]),
  walking: z.enum(["minimal", "moderate", "extensive"]),
  visitedPlaces: notes,
  avoidActivities: notes,
  additionalInstructions: notes,
});

export const tripDetailsSchema = draftProfileSchema
  .pick({ destinations: true, travellers: true, companions: true, transport: true })
  .extend({
    tripName: z.string().trim().min(1, "Enter a trip name."),
    destinations: z
      .array(
        location
          .min(1, "Enter a destination.")
          .refine((value) => countries.includes(value), "Choose a country from the list."),
      )
      .min(1, "Add at least one destination.")
      .max(10, "You can add up to 10 destinations.")
      .refine((items) => new Set(items).size === items.length, "Choose different countries."),
    departureDate: date,
    returnDate: date,
    startingLocation: location.min(1, "Tell us where your trip starts."),
    endingLocation: location.min(1, "Tell us where your trip ends."),
  })
  .superRefine((value, ctx) => {
    if (value.returnDate && value.departureDate && value.returnDate <= value.departureDate) {
      ctx.addIssue({
        code: "custom",
        path: ["returnDate"],
        message: "Your return date must be after your departure date.",
      });
    }
    if (value.companions === "solo" && value.travellers !== 1) {
      ctx.addIssue({
        code: "custom",
        path: ["travellers"],
        message: "Solo trips have one traveller. Change your companions for a group trip.",
      });
    }
  });

export const interestsSchema = draftProfileSchema.pick({ interests: true }).extend({
  topInterests: z
    .array(interestKeySchema)
    .length(3, "Choose your three favourite interests using the stars.")
    .refine((items) => new Set(items).size === items.length, "Choose three different interests."),
});
export const styleSchema = draftProfileSchema.pick({
  pace: true,
  adventureLevel: true,
  touristPreference: true,
  dailySchedule: true,
  freeTime: true,
  styleNotes: true,
});
export const practicalSchema = draftProfileSchema.pick({
  budget: true,
  accommodation: true,
  dailyTravelTime: true,
  walking: true,
  visitedPlaces: true,
  avoidActivities: true,
  additionalInstructions: true,
});
export const stepSchemas = [tripDetailsSchema, interestsSchema, styleSchema, practicalSchema];
export const profileSchema = tripDetailsSchema
  .and(interestsSchema)
  .and(styleSchema)
  .and(practicalSchema);
export const submissionSchema = z.object({
  profile: profileSchema,
});
// PostgreSQL timestamps include a UTC offset and may have microsecond precision.
export const savedProfileSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  answers: profileSchema,
});
export const persistedDraftSchema = z.object({
  version: z.literal(1),
  profileId: z.uuid(),
  sessionId: z.uuid(),
  profile: draftProfileSchema,
  step: z.number().int().min(0).max(4),
});

const profileReferenceSchema = savedProfileSchema.omit({ answers: true });
export const recoveryDraftSchema = z
  .object({
    version: z.literal(2),
    draftId: z.uuid(),
    revision: z.uuid(),
    modifiedAt: z.iso.datetime(),
    ownerId: z.uuid().nullable(),
    origin: z.enum(["pre-auth", "owned", "legacy"]),
    baseline: profileReferenceSchema.nullable(),
    profile: draftProfileSchema,
    step: z.number().int().min(0).max(4),
    furthestStep: z.number().int().min(0).max(4).optional(),
  })
  .transform((draft) => ({
    ...draft,
    furthestStep: Math.max(draft.step, draft.furthestStep ?? draft.step),
  }))
  .superRefine((draft, ctx) => {
    if (
      (draft.ownerId !== null) !== (draft.origin === "owned") ||
      (draft.baseline && draft.baseline.id !== draft.ownerId)
    ) {
      ctx.addIssue({ code: "custom", message: "Draft ownership and baseline must agree." });
    }
  });

export function validationErrors(error: z.ZodError, prefix = ""): FieldErrors {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.filter((part) => part !== prefix);
    const key = String(path[0] ?? "form");
    if (!errors[key]) errors[key] = issue.message;
  }
  return errors;
}
