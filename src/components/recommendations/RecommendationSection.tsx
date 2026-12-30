import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@/components/ui/Icon";
import type { CategoryConfiguration, PlaceRecommendation } from "@/types/recommendations";
import { PlaceCard } from "./PlaceCard";
import styles from "./recommendations.module.css";

export function RecommendationSection({
  id,
  category,
  places,
  favourite,
  expanded,
  onToggle,
  bookmarks,
  onToggleBookmark,
  bookmarkPending,
}: {
  id: string;
  category: CategoryConfiguration;
  places: PlaceRecommendation[];
  favourite: boolean;
  expanded: boolean;
  onToggle: () => void;
  bookmarks: ReadonlyMap<string, PlaceRecommendation>;
  onToggleBookmark: (place: PlaceRecommendation) => void;
  bookmarkPending?: boolean;
}) {
  const railRef = useRef<HTMLUListElement>(null);
  const [canScroll, setCanScroll] = useState({ left: false, right: false });

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || !expanded) return;
    function update() {
      if (!rail) return;
      setCanScroll({
        left: rail.scrollLeft > 2,
        right: rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 2,
      });
    }
    const observer = new ResizeObserver(update);
    observer.observe(rail);
    rail.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      rail.removeEventListener("scroll", update);
    };
  }, [expanded, places.length]);

  function scroll(direction: -1 | 1) {
    const rail = railRef.current;
    if (!rail) return;
    rail.scrollBy({
      left: direction * rail.clientWidth * 0.85,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }

  function handleKeys(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    scroll(event.key === "ArrowLeft" ? -1 : 1);
  }

  return (
    <section
      id={id}
      className={styles.section}
      aria-labelledby={`heading-${category.id}`}
      data-category={category.id}
    >
      <h2 id={`heading-${category.id}`} className={styles.sectionHeading}>
        <button
          id={`toggle-${category.id}`}
          className={styles.sectionToggle}
          type="button"
          aria-label={`Toggle ${category.name}`}
          aria-expanded={expanded}
          aria-controls={`places-${category.id}`}
          onClick={onToggle}
        >
          <span className={styles.categoryIcon}>
            <Icon name={category.icon} size={21} />
          </span>
          <span className={styles.sectionText}>
            <span className={styles.sectionTitle}>
              {category.name}
              {favourite && (
                <span className={styles.topInterest}>
                  <Icon name="star" size={11} />
                  Top interest
                </span>
              )}
            </span>
            <span className={styles.sectionDescription}>{category.description}</span>
          </span>
          <span className={styles.placeCount}>
            {places.length} <span>{places.length === 1 ? "place" : "places"}</span>
          </span>
          <span className={`${styles.chevron} ${expanded ? styles.chevronExpanded : ""}`}>
            <Icon name="chevronDown" size={18} />
          </span>
        </button>
      </h2>
      <div id={`places-${category.id}`} hidden={!expanded}>
        {places.length > 1 && (
          <div className={styles.railToolbar}>
            <span>Find a place that speaks to you</span>
            <div className={styles.railControls}>
              <button
                type="button"
                aria-label={`Previous ${category.name} recommendations`}
                aria-controls={`rail-${category.id}`}
                disabled={!canScroll.left}
                onClick={() => scroll(-1)}
              >
                <Icon name="arrowLeft" size={17} />
              </button>
              <button
                type="button"
                aria-label={`Next ${category.name} recommendations`}
                aria-controls={`rail-${category.id}`}
                disabled={!canScroll.right}
                onClick={() => scroll(1)}
              >
                <Icon name="arrowRight" size={17} />
              </button>
            </div>
          </div>
        )}
        <ul
          id={`rail-${category.id}`}
          className={styles.cardRail}
          ref={railRef}
          tabIndex={expanded ? 0 : -1}
          aria-label={`${category.name} recommendations; use arrow keys to scroll`}
          onKeyDown={handleKeys}
        >
          {places.map((place) => (
            <li key={place.id}>
              <PlaceCard
                place={place}
                bookmarked={bookmarks.has(place.id)}
                onToggleBookmark={onToggleBookmark}
                pending={bookmarkPending}
              />
            </li>
          ))}
        </ul>
        {places.length === 0 && (
          <p className={styles.emptyState}>
            There are no places in this category yet. Explore another interest.
          </p>
        )}
      </div>
    </section>
  );
}
