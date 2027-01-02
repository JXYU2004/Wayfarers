import type { Metadata } from "next";
import { itinerarySchema } from "@/modules/itinerary/contract";
import example from "../../../../../docs/stage-3/itinerary-example.json" with { type: "json" };
import { ItineraryFilesPreview } from "./ItineraryFilesPreview";

export const metadata: Metadata = {
  title: "Itinerary file controls preview | Wayfarers",
  robots: { index: false, follow: false },
};
export default function FileControlsPreviewPage() {
  return <ItineraryFilesPreview itinerary={itinerarySchema.parse(example)} />;
}
