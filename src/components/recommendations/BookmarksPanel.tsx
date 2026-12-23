import { useRef } from "react";
import { Icon } from "@/components/ui/Icon";
import { recommendationCategories } from "@/lib/recommendations/categories";
import type { PlaceRecommendation } from "@/types/recommendations";
import { PlaceCard } from "./PlaceCard";
import styles from "./recommendations.module.css";

export function BookmarksPanel({
  places,
  onToggleBookmark,
  onReturn,
}: {
  places: PlaceRecommendation[];
  onToggleBookmark: (place: PlaceRecommendation) => void;
  onReturn: () => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const returnRef = useRef<HTMLButtonElement>(null);

  function remove(place: PlaceRecommendation, index: number) {
    onToggleBookmark(place);
    // Keep keyboard focus useful when the focused card is removed from the grid.
    requestAnimationFrame(() => {
      const buttons =
        listRef.current?.querySelectorAll<HTMLButtonElement>("[data-bookmark-control]");
      const next = buttons?.[Math.min(index, buttons.length - 1)];
      (next ?? returnRef.current)?.focus({ preventScroll: true });
    });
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
      {places.length ? (
        <ul ref={listRef} className={styles.bookmarkGrid} aria-label="Bookmarked places">
          {places.map((place, index) => (
            <li key={place.id}>
              <PlaceCard
                place={place}
                bookmarked
                categoryName={
                  recommendationCategories.find(({ id }) => id === place.category)?.name
                }
                onToggleBookmark={(saved) => remove(saved, index)}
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
