import type { Metadata } from "next";
import { ItineraryView } from "@/components/itinerary/ItineraryView";
import styles from "@/components/itinerary/itinerary-states.module.css";

export const metadata: Metadata = { title: "Final itinerary | Wayfarers" };

/** Navigation destination only; never substitutes a sample for saved user data. */
export default function ItineraryPage() {
  return (
    <ItineraryView itinerary={null} title="Your final itinerary." destination="Your trip">
      <section
        id="itinerary-state"
        className={styles.statePanel}
        tabIndex={-1}
        aria-labelledby="itinerary-unconnected-title"
      >
        <div>
          <h2 id="itinerary-unconnected-title">Your itinerary isn’t available here yet.</h2>
          <p>
            Saved itinerary viewing isn’t connected yet. You can return to your recommended places
            or trip preferences.
          </p>
        </div>
      </section>
    </ItineraryView>
  );
}
