import { BedDouble } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import type { Itinerary } from "@/modules/itinerary/contract";
import styles from "./itinerary.module.css";

const activities = [
  ["morning", "Morning"],
  ["afternoon", "Afternoon"],
  ["evening", "Evening"],
] as const;
const meals = [
  ["breakfast", "Breakfast"],
  ["lunch", "Lunch"],
  ["dinner", "Dinner"],
] as const;

// Contract dates are calendar dates. UTC keeps labels stable across time zones.
function calendarDate(value: string) {
  return new Date(`${value}T00:00:00Z`);
}

function dateLabel(value: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(
    calendarDate(value),
  );
}

function Entries({ entries, empty }: { entries: readonly string[]; empty: string }) {
  if (!entries.length) return <p className={styles.empty}>{empty}</p>;
  return (
    <ul className={styles.entries}>
      {entries.map((entry, index) => (
        <li key={`${index}:${entry}`}>{entry}</li>
      ))}
    </ul>
  );
}

/** Shared renderer for the current plan and a supplied import preview. */
export function ItineraryDays({
  itinerary,
  idPrefix = "",
  ariaLabel = "Daily itinerary",
}: {
  itinerary: Itinerary;
  idPrefix?: string;
  ariaLabel?: string;
}) {
  return (
    <section aria-label={ariaLabel} className={styles.plan}>
      <div className={styles.columnHeadings} aria-hidden="true">
        <span>DAY &amp; DATE</span>
        <span>ACTIVITIES</span>
        <span>FOOD &amp; DRINK</span>
        <span>ACCOMMODATION</span>
        <span>PRACTICAL NOTES</span>
      </div>
      {itinerary.days.map((day, index) => (
        <article
          key={day.date}
          id={`${idPrefix}day-${day.date}`}
          className={styles.day}
          aria-labelledby={`${idPrefix}day-heading-${day.date}`}
          tabIndex={-1}
        >
          <header className={styles.dateCell}>
            <span className={styles.dateNumber}>{dateLabel(day.date, { day: "2-digit" })}</span>
            <div>
              <h2 id={`${idPrefix}day-heading-${day.date}`}>Day {index + 1}</h2>
              <time dateTime={day.date}>
                {dateLabel(day.date, { weekday: "short", day: "numeric", month: "short" })}
              </time>
            </div>
          </header>

          <section
            className={`${styles.cell} ${styles.activities}`}
            aria-label={`Day ${index + 1} activities`}
          >
            <h3 className={styles.cellTitle}>
              <Icon name="sun" size={17} />
              Activities
            </h3>
            <dl className={styles.blocks}>
              {activities.map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>
                    <Entries entries={day.activities[key]} empty="No activities planned." />
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section
            className={`${styles.cell} ${styles.food}`}
            aria-label={`Day ${index + 1} food and drink`}
          >
            <h3 className={styles.cellTitle}>
              <Icon name="utensils" size={17} />
              Food &amp; drink
            </h3>
            <dl className={styles.blocks}>
              {meals.map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{day.food[key] ?? <span className={styles.empty}>No suggestion.</span>}</dd>
                </div>
              ))}
              {day.food.others.length > 0 && (
                <div>
                  <dt>Other stops</dt>
                  <dd>
                    <Entries entries={day.food.others} empty="" />
                  </dd>
                </div>
              )}
            </dl>
          </section>

          <section
            className={`${styles.cell} ${styles.stay}`}
            aria-label={`Day ${index + 1} accommodation`}
          >
            <h3 className={styles.cellTitle}>
              <BedDouble size={17} strokeWidth={1.6} aria-hidden="true" />
              Accommodation
            </h3>
            <Entries entries={day.accommodations} empty="No accommodation listed." />
          </section>

          <section
            className={`${styles.cell} ${styles.notes}`}
            aria-label={`Day ${index + 1} practical notes`}
          >
            <h3 className={styles.cellTitle}>
              <Icon name="info" size={17} />
              Practical notes
            </h3>
            <Entries entries={day.additional_remarks} empty="No extra notes." />
          </section>
        </article>
      ))}
    </section>
  );
}
