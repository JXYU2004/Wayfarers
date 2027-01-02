import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import { tripPreferencesHref } from "@/lib/navigation";
import styles from "./journey-navigation.module.css";

const pages = [
  { id: "preferences", label: "Trip preferences", href: tripPreferencesHref },
  { id: "places", label: "Recommended places", href: "/recommendations" },
  { id: "itinerary", label: "Final itinerary", href: "/itinerary" },
] as const;

/** Explicit destinations: these arrows never submit forms or invoke generation. */
export function JourneyNavigation({ current }: { current: (typeof pages)[number]["id"] }) {
  const index = pages.findIndex((page) => page.id === current);
  return (
    <nav className={styles.navigation} aria-label="Journey pages">
      <span className={styles.context}>
        {pages[index].label}{" "}
        <small>
          {index + 1} / {pages.length}
        </small>
      </span>
      {(["previous", "next"] as const).map((direction) => {
        const target = pages[index + (direction === "previous" ? -1 : 1)];
        const icon = <Icon name={direction === "previous" ? "arrowLeft" : "arrowRight"} />;
        return target ? (
          <Link
            key={direction}
            href={target.href}
            prefetch={false}
            className={styles.arrow}
            aria-label={`${direction === "previous" ? "Previous" : "Next"} page: ${target.label}`}
            title={target.label}
          >
            {icon}
          </Link>
        ) : (
          <button
            key={direction}
            type="button"
            className={styles.arrow}
            disabled
            aria-label={
              direction === "previous"
                ? "Previous page unavailable: first page"
                : "Next page unavailable: last page"
            }
          >
            {icon}
          </button>
        );
      })}
    </nav>
  );
}
