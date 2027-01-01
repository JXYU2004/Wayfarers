import Link from "next/link";
import type { ReactNode } from "react";
import { BedDouble, MessageCircle } from "lucide-react";
import { BrandMark, Icon } from "@/components/ui/Icon";
import type { Itinerary } from "@/modules/itinerary/contract";
import styles from "./itinerary.module.css";

type ItineraryViewProps = {
  itinerary: Itinerary | null;
  title: string;
  destination: string;
  preview?: boolean;
  previewMessage?: string;
  previewControls?: ReactNode;
  children?: ReactNode;
};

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

/** Presentation only: callers supply validated content and its display context. */
export function ItineraryView({
  itinerary,
  title,
  destination,
  preview = false,
  previewMessage = "You’re viewing a sample plan for layout review. It hasn’t been generated or saved for your trip.",
  previewControls,
  children,
}: ItineraryViewProps) {
  // Node and browser ICU versions use different range spacing during hydration.
  const range = itinerary
    ? new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
        .formatRange(
          calendarDate(itinerary.days[0].date),
          calendarDate(itinerary.days[itinerary.days.length - 1].date),
        )
        .replace(/\s/g, " ")
    : null;

  return (
    <div className={styles.page}>
      <a className="skip-link" href="#itinerary-content">
        Skip to itinerary
      </a>
      <aside className={styles.sidebar} aria-label="Itinerary navigation">
        <Link
          href="/"
          prefetch={false}
          className={`brand ${styles.brand}`}
          aria-label="Wayfarers home"
        >
          <BrandMark />
          <span>WAYFARERS</span>
        </Link>
        <div className={styles.sidebarIntro}>
          <span className={styles.eyebrow}>YOUR JOURNEY</span>
          <p>{destination}</p>
          <span className={styles.sidebarDates}>{range}</span>
        </div>
        <nav className={styles.dayNavigation} aria-label="Itinerary days">
          <span className={styles.navigationLabel}>AT A GLANCE</span>
          {itinerary?.days.map((day, index) => (
            <a key={day.date} className={styles.dayLink} href={`#day-${day.date}`}>
              <span className={styles.dayNumber}>{String(index + 1).padStart(2, "0")}</span>
              <span>
                <strong>Day {index + 1}</strong>
                <span>
                  {dateLabel(day.date, { weekday: "short", day: "numeric", month: "short" })}
                </span>
              </span>
              <Icon name="arrowRight" size={14} />
            </a>
          ))}
          {!itinerary && (
            <a className={styles.dayLink} href="#itinerary-state">
              <Icon name="route" size={18} />
              <span>
                <strong>Itinerary overview</strong>
                <span>Your next steps</span>
              </span>
            </a>
          )}
          <a className={`${styles.dayLink} ${styles.chatLink}`} href="#itinerary-chat">
            <MessageCircle size={18} strokeWidth={1.6} aria-hidden="true" />
            <span>
              <strong>Itinerary chat</strong>
              <span>Coming later</span>
            </span>
          </a>
        </nav>
        <div className={styles.sidebarFooter}>
          <Icon name="compass" size={23} />
          <p>
            A little structure.
            <br />
            Room to explore.
          </p>
        </div>
      </aside>

      <main id="itinerary-content" className={styles.main} tabIndex={-1}>
        <Link href="/recommendations" prefetch={false} className={styles.backLink}>
          <Icon name="arrowLeft" size={16} />
          Back to Discover places
        </Link>
        <header className={styles.header}>
          <div>
            <span className={styles.eyebrow}>YOUR DAILY ITINERARY</span>
            <h1>{title}</h1>
            <div className={styles.tripDetails}>
              <span>
                <Icon name="mapPin" size={16} />
                {destination}
              </span>
              {itinerary && (
                <>
                  <span>
                    <Icon name="calendar" size={16} />
                    {range}
                  </span>
                  <span>
                    {itinerary.days.length} {itinerary.days.length === 1 ? "day" : "days"}
                  </span>
                </>
              )}
            </div>
          </div>
          {preview && <span className={styles.previewBadge}>Sample itinerary</span>}
        </header>

        {preview && (
          <div role="note" aria-label="Sample preview" className={styles.previewNotice}>
            <Icon name="info" size={18} />
            <p>{previewMessage}</p>
          </div>
        )}

        {previewControls}
        {children}

        {itinerary && (
          <section aria-label="Daily itinerary" className={styles.plan}>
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
                id={`day-${day.date}`}
                className={styles.day}
                aria-labelledby={`day-heading-${day.date}`}
                tabIndex={-1}
              >
                <header className={styles.dateCell}>
                  <span className={styles.dateNumber}>
                    {dateLabel(day.date, { day: "2-digit" })}
                  </span>
                  <div>
                    <h2 id={`day-heading-${day.date}`}>Day {index + 1}</h2>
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
                        <dd>
                          {day.food[key] ?? <span className={styles.empty}>No suggestion.</span>}
                        </dd>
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
        )}

        <section
          id="itinerary-chat"
          className={styles.chatPlaceholder}
          aria-labelledby="itinerary-chat-title"
          tabIndex={-1}
        >
          <span className={styles.chatIcon}>
            <MessageCircle size={24} strokeWidth={1.4} aria-hidden="true" />
          </span>
          <div>
            <div className={styles.chatHeading}>
              <h2 id="itinerary-chat-title">Itinerary chat</h2>
              <span className={styles.comingLater}>Coming later</span>
            </div>
            <p>
              A future space to discuss your plan and request changes. Chat isn’t available in this
              preview.
            </p>
          </div>
        </section>
        <footer className={styles.footer}>
          <BrandMark />
          <span>Good journeys begin with a little inspiration.</span>
        </footer>
      </main>
    </div>
  );
}
