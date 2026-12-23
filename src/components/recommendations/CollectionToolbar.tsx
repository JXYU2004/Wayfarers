import type { KeyboardEvent } from "react";
import { Icon } from "@/components/ui/Icon";
import { formatGenerationDate } from "@/lib/recommendations/sample-history";
import type { RecommendationGeneration, RecommendationView } from "@/types/recommendations";
import styles from "./recommendations.module.css";

export function CollectionToolbar({
  view,
  bookmarkCount,
  generations,
  selectedId,
  onViewChange,
  onGenerationChange,
}: {
  view: RecommendationView;
  bookmarkCount: number;
  generations: RecommendationGeneration[];
  selectedId: string;
  onViewChange: (view: RecommendationView) => void;
  onGenerationChange: (id: string) => void;
}) {
  function handleTabKeys(event: KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? "recommendations"
        : event.key === "End"
          ? "bookmarks"
          : view === "recommendations"
            ? "bookmarks"
            : "recommendations";
    onViewChange(next);
    document.getElementById(`${next}-tab`)?.focus();
  }

  return (
    <div className={styles.collectionTools}>
      <div className={styles.collectionToolbar}>
        <div className={styles.viewTabs} role="tablist" aria-label="Explore your collections">
          <button
            id="recommendations-tab"
            type="button"
            role="tab"
            aria-selected={view === "recommendations"}
            aria-controls="recommendations-panel"
            tabIndex={view === "recommendations" ? 0 : -1}
            onClick={() => onViewChange("recommendations")}
            onKeyDown={handleTabKeys}
          >
            <Icon name="compass" size={17} />
            Recommendations
          </button>
          <button
            id="bookmarks-tab"
            type="button"
            role="tab"
            aria-selected={view === "bookmarks"}
            aria-controls="bookmarks-panel"
            tabIndex={view === "bookmarks" ? 0 : -1}
            onClick={() => onViewChange("bookmarks")}
            onKeyDown={handleTabKeys}
          >
            <Icon name="heart" size={17} />
            Bookmarks{" "}
            <span className={styles.bookmarkCount} aria-live="polite" aria-atomic="true">
              {bookmarkCount}
            </span>
          </button>
        </div>
        <div className={styles.historyField}>
          <label htmlFor="recommendation-history">
            <Icon name="calendar" size={16} /> History
          </label>
          <select
            id="recommendation-history"
            value={selectedId}
            onChange={(event) => onGenerationChange(event.target.value)}
          >
            {generations.map((generation, index) => (
              <option key={generation.id} value={generation.id}>
                {generation.tripName} · {formatGenerationDate(generation.createdAt)} ·{" "}
                {generation.destinations.join(", ")}
                {index === 0 ? " · Latest" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className={styles.sessionNote}>
        Illustrative history. Bookmarks stay with you until you reload or leave this page.
      </p>
    </div>
  );
}
