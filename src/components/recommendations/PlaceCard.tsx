import Image from "next/image";
import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import type { PlaceRecommendation } from "@/types/recommendations";
import styles from "./recommendations.module.css";

export function PlaceCard({
  place,
  bookmarked,
  onToggleBookmark,
  categoryName,
  pending = false,
}: {
  place: PlaceRecommendation;
  bookmarked: boolean;
  onToggleBookmark: (place: PlaceRecommendation) => void;
  categoryName?: string;
  pending?: boolean;
}) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const bookmarkLabel = bookmarked
    ? `Remove ${place.name} from bookmarks`
    : `Bookmark ${place.name}`;
  return (
    <article className={styles.card}>
      <div className={styles.cardImage}>
        {place.imageUrl && failedImage !== place.imageUrl ? (
          <Image
            src={place.imageUrl}
            alt=""
            fill
            sizes="(max-width: 600px) 78vw, 280px"
            unoptimized={place.imageUrl.endsWith(".svg")}
            onError={() => setFailedImage(place.imageUrl ?? null)}
          />
        ) : (
          <div className={styles.imageFallback} role="img" aria-label="Place image unavailable">
            <Icon name="mountain" size={35} />
            <span>A place to discover</span>
          </div>
        )}
        <button
          type="button"
          className={`${styles.bookmarkButton} ${styles.itineraryButton}`}
          aria-label="Add to itinerary"
          aria-disabled="true"
          title="Add to itinerary (coming soon)"
        >
          <Icon name="plus" size={21} />
        </button>
        <button
          type="button"
          className={styles.bookmarkButton}
          aria-label={bookmarkLabel}
          title={bookmarkLabel}
          aria-pressed={bookmarked}
          data-bookmark-control
          disabled={pending}
          aria-busy={pending || undefined}
          onClick={(event) => {
            event.stopPropagation();
            onToggleBookmark(place);
          }}
        >
          <Icon name="heart" size={21} />
        </button>
        <span className={styles.imageLabel}>Illustrative preview</span>
      </div>
      <div className={styles.cardBody}>
        {categoryName && <span className={styles.cardCategory}>{categoryName}</span>}
        <h3>{place.name}</h3>
        <ul className={styles.tags} aria-label="Place tags">
          {place.tags.map((tag, index) => (
            <li key={`${tag}:${index}`}>{tag}</li>
          ))}
        </ul>
        <p>{place.description}</p>
        {place.personalisedReason && (
          <div className={styles.personalisedReason}>
            <strong>Why you may enjoy it</strong>
            <p>{place.personalisedReason}</p>
          </div>
        )}
      </div>
    </article>
  );
}
