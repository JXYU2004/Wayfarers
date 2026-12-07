import Image from "next/image";
import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import type { PlaceRecommendation } from "@/types/recommendations";
import styles from "./recommendations.module.css";

export function PlaceCard({ place }: { place: PlaceRecommendation }) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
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
        <span className={styles.imageLabel}>Illustrative preview</span>
      </div>
      <div className={styles.cardBody}>
        <h3>{place.name}</h3>
        <ul className={styles.tags} aria-label="Place tags">
          {place.tags.map((tag, index) => (
            <li key={`${tag}-${index}`}>{tag}</li>
          ))}
        </ul>
        <p>{place.description}</p>
        {place.personalisedReason && (
          <p className={styles.personalisedReason}>
            <strong>Why you’ll like it</strong>
            <br />
            {place.personalisedReason}
          </p>
        )}
      </div>
    </article>
  );
}
