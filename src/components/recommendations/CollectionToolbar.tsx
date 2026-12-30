import type { KeyboardEvent } from "react";
import { Icon } from "@/components/ui/Icon";
import type { HistorySummary } from "@/modules/recommendations/library-contract";
import type { RecommendationView } from "@/types/recommendations";
import styles from "./recommendations.module.css";

export function CollectionToolbar({
  view,
  bookmarkCount,
  history,
  selectedId,
  loading,
  onGenerationChange,
  onViewChange,
  onRefreshHistory,
}: {
  view: RecommendationView;
  bookmarkCount: number | null;
  history: HistorySummary[];
  selectedId: string;
  loading: boolean;
  onGenerationChange: (id: string) => void;
  onViewChange: (view: RecommendationView) => void;
  onRefreshHistory: () => void;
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
              {bookmarkCount ?? "…"}
            </span>
          </button>
        </div>
        <div className={styles.historyField}>
          <label htmlFor="recommendation-history">
            <Icon name="calendar" size={16} /> History
          </label>
          <select
            id="recommendation-history"
            value={history.some(({ id }) => id === selectedId) ? selectedId : ""}
            disabled={loading || history.length === 0}
            aria-busy={loading || undefined}
            onChange={(event) => onGenerationChange(event.target.value)}
          >
            <option value="" disabled>
              {loading
                ? "Loading history…"
                : history.length
                  ? "Choose a collection"
                  : "No history yet"}
            </option>
            {history.map((collection, index) => (
              <option key={collection.id} value={collection.id}>
                {collection.tripName} ·{" "}
                {new Date(collection.createdAt).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}{" "}
                · {collection.destinations.join(", ")}
                {index === 0 ? " · Latest" : ""}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={styles.historyRefresh}
            onClick={onRefreshHistory}
            aria-label="Refresh history"
          >
            Refresh
          </button>
        </div>
      </div>
    </div>
  );
}
