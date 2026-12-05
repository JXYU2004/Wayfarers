"use client";

import { useEffect, useState } from "react";
import {
  readRecommendationPreferences,
  samplePreferences,
} from "@/lib/recommendations/preferences";
import type { PlaceRecommendation, RecommendationPreferences } from "@/types/recommendations";
import { RecommendationDashboard } from "./RecommendationDashboard";
import styles from "./recommendations.module.css";

export function RecommendationExperience({
  recommendations,
}: {
  recommendations: PlaceRecommendation[];
}) {
  const [preferences, setPreferences] = useState<RecommendationPreferences | null>(null);

  useEffect(() => {
    let initial = samplePreferences;
    try {
      initial = readRecommendationPreferences(window.localStorage);
    } catch {
      // Accessing localStorage itself can throw when browser storage is blocked.
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Read the existing browser draft after hydration without a flash of sample preferences.
    setPreferences(initial);
  }, []);

  if (!preferences) {
    return (
      <main className={styles.loading} aria-busy="true">
        <p role="status">Opening your discoveries…</p>
      </main>
    );
  }

  return <RecommendationDashboard recommendations={recommendations} preferences={preferences} />;
}
