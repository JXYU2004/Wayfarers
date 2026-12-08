export type InterestKey =
  | "nature"
  | "adventure"
  | "culture"
  | "food"
  | "shopping"
  | "photography"
  | "relaxation"
  | "hiddenGems";

export interface TravelProfile {
  tripName: string;
  destinations: string[];
  departureDate: string;
  returnDate: string;
  travellers: number;
  companions: "solo" | "friends" | "family" | "partner" | "other";
  startingLocation: string;
  endingLocation: string;
  transport: "public" | "car" | "combination" | "undecided";
  interests: Record<InterestKey, number>;
  topInterests: InterestKey[];
  pace: "relaxed" | "balanced" | "packed";
  adventureLevel: "easy" | "moderate" | "adventurous";
  touristPreference: "iconic" | "local" | "mixture";
  dailySchedule: "early" | "flexible" | "late";
  freeTime: "structured" | "some" | "spontaneous";
  styleNotes: string;
  budget: "budget" | "midrange" | "premium" | "luxury" | "undecided";
  accommodation: "hostels" | "hotels" | "resorts" | "flexible";
  dailyTravelTime: "under1" | "1to2" | "2to3" | "3to5" | "flexible";
  walking: "minimal" | "moderate" | "extensive";
  visitedPlaces: string;
  avoidActivities: string;
  additionalInstructions: string;
}

export type FieldErrors = Partial<Record<keyof TravelProfile, string>>;

export interface StepProps {
  profile: TravelProfile;
  update: <K extends keyof TravelProfile>(key: K, value: TravelProfile[K]) => void;
  errors: FieldErrors;
}

export interface SavedProfile {
  id: string;
  createdAt: string;
  updatedAt: string;
  answers: TravelProfile;
}
