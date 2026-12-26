import { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { recommendationCategories } from "@/lib/recommendations/categories";
import type { PlaceRecommendation } from "@/types/recommendations";
import { PlaceCard } from "./PlaceCard";
import styles from "./recommendations.module.css";

export function BookmarksPanel({
  places,
  onToggleBookmark,
  onReturn,
  pending,
  loaded,
}: {
  places: PlaceRecommendation[];
  onToggleBookmark: (place: PlaceRecommendation) => Promise<boolean>;
  onReturn: () => void;
  pending: boolean;
  loaded: boolean;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const returnRef = useRef<HTMLButtonElement>(null);
  const [confirmedRemoval, setConfirmedRemoval] = useState<{ id: string; index: number } | null>(
    null,
  );
  const focusedRemoval = useRef(confirmedRemoval);

  useLayoutEffect(() => {
    if (
      !confirmedRemoval ||
      focusedRemoval.current === confirmedRemoval ||
      pending ||
      places.some(({ id }) => id === confirmedRemoval.id)
    )
      return;
    // Wait for the confirmed copy to leave the committed DOM and controls to
    // become enabled. An animation frame can run before React commits the update.
    focusedRemoval.current = confirmedRemoval;
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>("[data-bookmark-control]");
    const next = buttons?.[Math.min(confirmedRemoval.index, buttons.length - 1)];
    (next ?? returnRef.current)?.focus({ preventScroll: true });
  }, [confirmedRemoval, pending, places]);

  async function remove(place: PlaceRecommendation, index: number) {
    if (!(await onToggleBookmark(place))) return;
    setConfirmedRemoval({ id: place.id, index });
  }

  return (
    <>
      <div className={styles.bookmarksHeading}>
        <div>
          <h2>Your bookmarked places</h2>
          <p>A little collection of favourites, from every journey you explore.</p>
        </div>
        <button ref={returnRef} type="button" className={styles.textButton} onClick={onReturn}>
          <Icon name="arrowLeft" size={15} /> Back to recommendations
        </button>
      </div>
      {!loaded ? (
        <p aria-live="polite">Load your bookmarks to see saved places.</p>
      ) : places.length ? (
        <ul ref={listRef} className={styles.bookmarkGrid} aria-label="Bookmarked places">
          {places.map((place, index) => (
            <li key={place.id}>
              <PlaceCard
                place={place}
                bookmarked
                categoryName={
                  (recommendationCategories.find(({ id }) => id === place.category)?.name ??
                    "Unclassified") + (place.country ? " · " + place.country : "")
                }
                onToggleBookmark={(saved) => {
                  void remove(saved, index);
                }}
                pending={pending}
              />
            </li>
          ))}
        </ul>
      ) : (
        <div className={styles.bookmarksEmpty}>
          <span className={styles.emptyHeart}>
            <Icon name="heart" size={27} />
          </span>
          <h3>Keep a little inspiration.</h3>
          <p>Tap the heart on a place you’d love to revisit. You’ll find your favourites here.</p>
          <button type="button" className={styles.bookmarkPrimaryButton} onClick={onReturn}>
            Explore recommendations <Icon name="arrowRight" size={16} />
          </button>
        </div>
      )}
    </>
  );
}
