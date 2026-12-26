import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { BrandMark, Icon } from "@/components/ui/Icon";
import { orderCategories } from "@/lib/recommendations/categories";
import { tripPreferencesHref } from "@/lib/navigation";
import type { RecommendationSummary } from "@/modules/recommendations/read-contract";
import type {
  PlaceRecommendation,
  RecommendationCategory,
  RecommendationPreferences,
} from "@/types/recommendations";
import { BookmarksPanel } from "./BookmarksPanel";
import { BookmarkCountryDialog } from "./BookmarkCountryDialog";
import { recommendationsFromResult } from "@/lib/recommendations/results";
import { CollectionToolbar } from "./CollectionToolbar";
import { useRecommendationCollections } from "./RecommendationCollectionProvider";
import { RecommendationSection } from "./RecommendationSection";
import styles from "./recommendations.module.css";

function sectionId(category: RecommendationCategory) {
  return `discover-${category}`;
}

export function RecommendationDashboard({
  recommendations: latestRecommendations,
  preferences,
  profileNotice,
  requestNotice,
  collection: latestCollection,
  collectionNotice,
}: {
  recommendations: PlaceRecommendation[];
  preferences: RecommendationPreferences;
  profileNotice?: { message: string; onRetry?: () => void };
  requestNotice?: {
    message: string;
    onRetry?: () => void;
    retryLabel?: string;
    busy?: boolean;
    onCancel?: () => void;
    cancelling?: boolean;
  };
  collection: RecommendationSummary | null;
  collectionNotice?: { message: string; onRetry?: () => void };
}) {
  const library = useRecommendationCollections();
  const { view, setView, bookmarks, toggleBookmark } = library;
  const collection =
    library.selected ??
    (latestCollection && !library.missing.includes(latestCollection.id) ? latestCollection : null);
  const recommendations = library.selected
    ? recommendationsFromResult(library.selected)
    : collection
      ? latestRecommendations
      : [];
  const bookmarkPending = Boolean(library.busy) || !library.bookmarksLoaded;
  const categories = useMemo(
    () => orderCategories(preferences.favourites, preferences.scores),
    [preferences.favourites, preferences.scores],
  );
  const [expanded, setExpanded] = useState<Set<RecommendationCategory>>(
    () => new Set(preferences.favourites),
  );
  const [active, setActive] = useState(categories[0].id);
  const sidebarRef = useRef<HTMLElement>(null);
  const navigationTarget = useRef<RecommendationCategory | null>(null);
  const cancelDialog = useRef<HTMLDialogElement>(null);
  const keepGeneratingButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let frame = 0;
    let settleTimer = 0;
    function updateActive() {
      frame = 0;
      if (navigationTarget.current || view !== "recommendations") return;
      const firstSection = document.getElementById(sectionId(categories[0].id));
      // Use the same offset as anchor navigation, including the compact sticky bar.
      const offset = firstSection ? parseFloat(getComputedStyle(firstSection).scrollMarginTop) : 24;
      const visible = categories.filter((category) => {
        const section = document.getElementById(sectionId(category.id));
        return section && section.getBoundingClientRect().top <= offset + 8;
      });
      const atBottom =
        window.scrollY > 0 &&
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 3;
      setActive(
        atBottom ? categories[categories.length - 1].id : (visible.at(-1)?.id ?? categories[0].id),
      );
    }
    function onScroll() {
      if (!frame) frame = requestAnimationFrame(updateActive);
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        if (navigationTarget.current) navigationTarget.current = null;
        else updateActive();
      }, 140);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settleTimer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [categories, view]);

  // Keep the active mobile tab visible without moving the document vertically.
  useEffect(() => {
    const nav = sidebarRef.current?.querySelector("nav");
    const item = nav?.querySelector<HTMLElement>(`[data-category="${active}"]`);
    if (!nav || !item || nav.scrollWidth <= nav.clientWidth) return;
    if (
      item.offsetLeft < nav.scrollLeft ||
      item.offsetLeft + item.offsetWidth > nav.scrollLeft + nav.clientWidth
    ) {
      nav.scrollTo({ left: item.offsetLeft - (nav.clientWidth - item.offsetWidth) / 2 });
    }
  }, [active]);

  function navigateTo(category: RecommendationCategory) {
    setView("recommendations");
    navigationTarget.current = category;
    setActive(category);
    setExpanded((current) => new Set(current).add(category));
    requestAnimationFrame(() => {
      document.getElementById(`toggle-${category}`)?.focus({ preventScroll: true });
      document.getElementById(sectionId(category))?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
        block: "start",
      });
      // Clear even when the section was already at the scroll target.
      window.setTimeout(() => {
        if (navigationTarget.current === category) navigationTarget.current = null;
      }, 1200);
    });
  }

  function toggle(category: RecommendationCategory) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  function returnToRecommendations() {
    setView("recommendations");
    document.getElementById("recommendations-tab")?.focus();
  }

  return (
    <div className={styles.dashboard}>
      <a className="skip-link" href="#discoveries">
        Skip to recommendations
      </a>
      <aside className={styles.sidebar} ref={sidebarRef} aria-label="Explore places">
        <Link
          href={tripPreferencesHref}
          className={`brand ${styles.brand}`}
          aria-label="Wayfarers trip preferences"
        >
          <BrandMark />
          <span>WAYFARERS</span>
        </Link>
        <div className={styles.sidebarIntro}>
          <span className={styles.eyebrow}>YOUR JOURNEY</span>
          <p>Follow your curiosity.</p>
        </div>
        <h2 className={styles.navHeading}>Explore</h2>
        <nav className={styles.categoryNav} aria-label="Recommendation categories">
          {(collection ? categories : []).map((category) => (
            <a
              key={category.id}
              href={`#${sectionId(category.id)}`}
              data-category={category.id}
              className={`${styles.navItem} ${view === "recommendations" && active === category.id ? styles.navActive : ""}`}
              aria-current={
                view === "recommendations" && active === category.id ? "location" : undefined
              }
              onClick={(event) => {
                event.preventDefault();
                navigateTo(category.id);
              }}
            >
              <Icon name={category.icon} size={18} />
              <span>{category.name}</span>
              {preferences.favourites.includes(category.id) && (
                <span className={styles.navStar}>
                  <Icon name="star" size={11} />
                  <span className="sr-only">Top interest</span>
                </span>
              )}
            </a>
          ))}
        </nav>
        <div className={styles.sidebarFooter}>
          <div className={styles.sidebarNote}>
            <Icon name="compass" size={25} />
            <p>
              A little curiosity.
              <br />A world of possibilities.
            </p>
          </div>
          <Link href={tripPreferencesHref} className={styles.preferencesLink}>
            <Icon name="arrowLeft" size={16} />
            Trip preferences
          </Link>
        </div>
      </aside>

      <main id="discoveries" className={styles.main} tabIndex={-1}>
        <div className={styles.topbar}>
          <span>
            <Icon name="compass" size={16} />
            Your travel discoveries
          </span>
          <span className={styles.stageLabel}>
            02 <span>/</span> Explore places
          </span>
        </div>
        <header className={styles.intro}>
          <span className={styles.eyebrow}>LESS PLANNING, MORE POSSIBILITY</span>
          <h1>Discover your next adventure.</h1>
          <p>Places to spark your curiosity, with your favourite travel interests first.</p>
          <div className={styles.tripSummary}>
            <Icon name="mapPin" size={17} />
            <span>
              {preferences.destinations.length
                ? `Your trip: ${preferences.destinations.join(" · ")}`
                : "Your saved travel recommendations"}
            </span>
          </div>
        </header>

        {collection && (
          <div
            className={styles.previewNote}
            role="region"
            aria-label="Saved recommendation collection"
          >
            <Icon name="info" size={17} />
            <p>
              <strong>{collection.tripName}</strong>
              {" · Created "}
              <time dateTime={collection.createdAt}>
                {new Date(collection.createdAt).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
              .{" "}
              {preferences.source === "saved"
                ? "Your saved starred interests set the order below."
                : "Saved trip preferences are unavailable; categories use their usual order."}
            </p>
          </div>
        )}

        {collectionNotice && (
          <div role="region" aria-label="Saved recommendations" className={styles.previewNote}>
            <Icon name="info" size={17} />
            <div>
              <p role="status">{collectionNotice.message}</p>
              {collectionNotice.onRetry && (
                <div className={styles.noticeActions}>
                  <button type="button" onClick={collectionNotice.onRetry}>
                    Retry loading recommendations
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {profileNotice && (
          <div
            role="region"
            aria-label="Saved trip preferences"
            className={`${styles.previewNote} ${styles.profileNotice}`}
          >
            <Icon name="info" size={17} />
            <div>
              <p role="status">{profileNotice.message}</p>
              <div className={styles.noticeActions}>
                <Link href={tripPreferencesHref}>Trip preferences</Link>
                {profileNotice.onRetry && (
                  <button type="button" onClick={profileNotice.onRetry}>
                    Retry loading profile
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {requestNotice && (
          <div
            role="region"
            aria-label="Saved recommendation status"
            aria-busy={requestNotice.busy || requestNotice.cancelling || undefined}
            className={`${styles.previewNote} ${styles.profileNotice}`}
          >
            <Icon name="info" size={17} />
            <div className={requestNotice.onCancel ? styles.requestDetails : undefined}>
              <p role="status">{requestNotice.message}</p>
              <div className={requestNotice.onCancel ? styles.cancelActions : styles.noticeActions}>
                {requestNotice.onCancel ? (
                  <button
                    type="button"
                    className={styles.cancelLink}
                    disabled={requestNotice.cancelling}
                    onClick={() => {
                      cancelDialog.current?.showModal();
                      keepGeneratingButton.current?.focus();
                    }}
                  >
                    {requestNotice.cancelling ? "Cancelling…" : "Cancel generation"}
                  </button>
                ) : (
                  <Link href={tripPreferencesHref}>Trip preferences</Link>
                )}
                {requestNotice.onRetry && (
                  <button
                    type="button"
                    className={requestNotice.onCancel ? styles.cancelLink : undefined}
                    disabled={requestNotice.cancelling}
                    onClick={requestNotice.onRetry}
                  >
                    {requestNotice.retryLabel ?? "Retry checking recommendations"}
                  </button>
                )}
                {requestNotice.onCancel && (
                  <Link
                    href={tripPreferencesHref}
                    className={`${styles.cancelButton} ${styles.primaryButton}`}
                  >
                    See trip preferences
                  </Link>
                )}
              </div>
            </div>
          </div>
        )}

        {requestNotice?.onCancel && (
          <dialog
            ref={cancelDialog}
            className={styles.cancelDialog}
            aria-labelledby="cancel-generation-title"
            aria-describedby="cancel-generation-warning"
          >
            <h2 id="cancel-generation-title">Cancel recommendation generation?</h2>
            <p id="cancel-generation-warning">
              The full token amount reserved for this attempt will <strong>not be refunded</strong>.
            </p>
            <p>Your saved trip preferences and previous recommendations will remain available.</p>
            <form method="dialog" className={styles.dialogActions}>
              <button
                type="submit"
                className={`${styles.cancelButton} ${styles.cancelDanger}`}
                disabled={requestNotice.cancelling}
                onClick={requestNotice.onCancel}
              >
                Cancel generation
              </button>
              <button
                ref={keepGeneratingButton}
                type="submit"
                className={`${styles.cancelButton} ${styles.primaryButton}`}
              >
                Keep generating
              </button>
            </form>
          </dialog>
        )}

        {library.ownerId && (
          <>
            <CollectionToolbar
              view={view}
              bookmarkCount={library.bookmarksLoaded ? bookmarks.size : null}
              history={library.history}
              selectedId={library.selecting ?? collection?.id ?? ""}
              loading={!library.historyLoaded}
              onGenerationChange={library.selectGeneration}
              onViewChange={setView}
            />
            <div
              role="region"
              aria-label="Recommendation history"
              aria-live="polite"
              className={styles.previewNote}
              aria-busy={Boolean(library.selecting) || undefined}
            >
              <div>
                <p>
                  {library.selectionError ??
                    library.historyError ??
                    (library.selecting
                      ? "Loading the selected collection…"
                      : !library.historyLoaded
                        ? "Loading your recommendation history…"
                        : library.history.length === 0
                          ? "No retained recommendation collections."
                          : library.selected && library.selected.id !== latestCollection?.id
                            ? "You’re viewing a retained collection. Your current saved-trip request is tracked separately above."
                            : "Your retained recommendation collections are available in History.")}
                </p>
                <div className={styles.noticeActions}>
                  <button type="button" onClick={library.refreshLibrary}>
                    {library.historyError ? "Retry loading history" : "Refresh history"}
                  </button>
                  {library.history[0] && collection?.id !== library.history[0].id && (
                    <button
                      type="button"
                      onClick={() => library.selectGeneration(library.history[0].id)}
                    >
                      Back to latest
                    </button>
                  )}
                </div>
              </div>
            </div>
            {(!library.bookmarksLoaded ||
              library.bookmarkError ||
              library.busy ||
              library.mutationError) && (
              <div
                role="region"
                aria-label="Saved bookmarks"
                aria-live="polite"
                className={styles.previewNote}
                aria-busy={Boolean(library.busy) || undefined}
              >
                <div>
                  <p>
                    {library.mutationError ??
                      library.bookmarkError ??
                      (library.busy === "save"
                        ? "Saving bookmark…"
                        : library.busy === "delete"
                          ? "Removing bookmark…"
                          : "Loading your bookmarks…")}
                  </p>
                  <div className={styles.noticeActions}>
                    {library.bookmarkError && (
                      <button type="button" onClick={library.refreshLibrary}>
                        Retry loading bookmarks
                      </button>
                    )}
                    {library.retryDelete && (
                      <button
                        type="button"
                        disabled={Boolean(library.busy)}
                        onClick={library.retryRemoval}
                      >
                        Retry removing bookmark
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
            <BookmarkCountryDialog />

            <div
              id="recommendations-panel"
              role="tabpanel"
              aria-labelledby="recommendations-tab"
              hidden={view !== "recommendations"}
              tabIndex={0}
            >
              {collection && (
                <>
                  <div className={styles.collectionHeading}>
                    <p>Explore by interest</p>
                    <span>
                      {categories.length} categories <span aria-hidden="true">·</span>{" "}
                      {recommendations.length} places
                    </span>
                  </div>
                  <div className={styles.sections}>
                    {categories.map((category) => (
                      <RecommendationSection
                        key={category.id}
                        id={sectionId(category.id)}
                        category={category}
                        places={recommendations.filter((place) => place.category === category.id)}
                        favourite={preferences.favourites.includes(category.id)}
                        expanded={expanded.has(category.id)}
                        onToggle={() => toggle(category.id)}
                        bookmarks={bookmarks}
                        onToggleBookmark={toggleBookmark}
                        bookmarkPending={bookmarkPending}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
            <div
              id="bookmarks-panel"
              role="tabpanel"
              aria-labelledby="bookmarks-tab"
              hidden={view !== "bookmarks"}
              tabIndex={0}
            >
              <BookmarksPanel
                places={[...bookmarks.values()]}
                onToggleBookmark={toggleBookmark}
                onReturn={returnToRecommendations}
                pending={bookmarkPending}
                loaded={library.bookmarksLoaded}
              />
            </div>
          </>
        )}
        <footer className={styles.pageFooter}>
          <BrandMark />
          <p>Good journeys begin with a little inspiration.</p>
          <span>Made for your kind of travel.</span>
        </footer>
      </main>
    </div>
  );
}
