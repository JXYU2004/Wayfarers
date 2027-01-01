"use client";

import { useState } from "react";
import { ItineraryPage } from "@/components/itinerary/ItineraryPage";
import styles from "@/components/itinerary/itinerary-states.module.css";
import type { ItineraryPreviewCase } from "./samples";

export function ItineraryStatesPreview({ cases }: { cases: ItineraryPreviewCase[] }) {
  const [selected, setSelected] = useState(cases[0].id);
  const [feedback, setFeedback] = useState<{ label: string; count: number } | null>(null);
  const sample = cases.find((entry) => entry.id === selected) ?? cases[0];

  function recordAction(label: string) {
    setFeedback((previous) => ({ label, count: (previous?.count ?? 0) + 1 }));
  }

  return (
    <ItineraryPage
      state={sample.state}
      title={sample.title ?? "Kyoto, day by day."}
      destination="Kyoto, Japan"
      preview
      onGenerate={() => recordAction("Create itinerary")}
      onRetryRetrieval={() => recordAction("Retry loading itinerary")}
      onRetryGeneration={() => recordAction("Retry generation")}
      previewControls={
        <section className={styles.previewControls} aria-label="Sample state controls">
          <div className={styles.previewPicker}>
            <label htmlFor="itinerary-sample-state">Preview a page state</label>
            <select
              id="itinerary-sample-state"
              value={selected}
              aria-describedby="itinerary-sample-description"
              onChange={(event) => {
                setSelected(event.target.value);
                setFeedback(null);
              }}
            >
              {cases.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </div>
          <p id="itinerary-sample-description" className={styles.previewDescription}>
            {sample.description}
          </p>
          <p
            role="status"
            aria-label="Demo action feedback"
            aria-atomic="true"
            className={styles.demoFeedback}
          >
            {feedback && (
              <>
                Demo action {feedback.count}: {feedback.label}. No request was sent; this sample
                state is unchanged.
              </>
            )}
          </p>
        </section>
      }
    />
  );
}
