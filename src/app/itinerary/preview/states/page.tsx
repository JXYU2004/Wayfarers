import type { Metadata } from "next";
import { ItineraryStatesPreview } from "./ItineraryStatesPreview";
import { itineraryPreviewCases } from "./samples";

export const metadata: Metadata = {
  title: "Itinerary state previews | Wayfarers",
  description: "Sample itinerary page states for reviewing the Wayfarers UI.",
  robots: { index: false, follow: false },
};

export default function ItineraryStatesPreviewPage() {
  return <ItineraryStatesPreview cases={itineraryPreviewCases} />;
}
