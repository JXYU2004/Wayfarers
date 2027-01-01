import type { Metadata } from "next";
import { ItineraryView } from "@/components/itinerary/ItineraryView";
import { itinerarySchema } from "@/modules/itinerary/contract";
import example from "../../../../docs/stage-3/itinerary-example.json" with { type: "json" };

export const metadata: Metadata = {
  title: "Itinerary preview | Wayfarers",
  description: "A sample itinerary for reviewing the Wayfarers page layout.",
  robots: { index: false, follow: false },
};

// This route deliberately renders the checked-in example, never saved trip data.
const sampleItinerary = itinerarySchema.parse(example);

export default function ItineraryPreviewPage() {
  return (
    <ItineraryView
      itinerary={sampleItinerary}
      title="Kyoto, day by day."
      destination="Kyoto, Japan"
      preview
    />
  );
}
