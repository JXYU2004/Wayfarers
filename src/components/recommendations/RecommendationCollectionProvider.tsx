"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { PlaceRecommendation, RecommendationView } from "@/types/recommendations";
import {
  occurrenceKey,
  type SavedPlace,
  type HistorySummary,
  type HistoryContent,
} from "@/modules/recommendations/library-contract";
import { responseCategoryMap } from "@/lib/recommendations/results";
import * as api from "@/lib/recommendations/library-api";
import { SessionLost, IdentityChanged } from "@/lib/recommendations/client-api";
import {
  useRecommendationSession,
  useRecommendationSnapshot,
} from "./RecommendationRequestProvider";

type Draft = { place: PlaceRecommendation; country: string; error?: string; unavailable?: boolean };
type Library = {
  ownerId: string | null;
  epoch: number;
  view: RecommendationView;
  saved: SavedPlace[];
  history: HistorySummary[];
  bookmarksLoaded: boolean;
  historyLoaded: boolean;
  bookmarkError?: string;
  historyError?: string;
  selectionError?: string;
  selected: HistoryContent | null;
  selecting: string | null;
  missing: string[];
  draft: Draft | null;
  busy: "save" | "delete" | null;
  mutationError?: string;
  retryDelete?: string;
};
function empty(ownerId: string | null, epoch: number): Library {
  return {
    ownerId,
    epoch,
    view: "recommendations",
    saved: [],
    history: [],
    bookmarksLoaded: false,
    historyLoaded: false,
    selected: null,
    selecting: null,
    missing: [],
    draft: null,
    busy: null,
  };
}
export function cardFromBookmark(saved: SavedPlace): PlaceRecommendation {
  const category = saved.source ? responseCategoryMap[saved.source.category] : null;
  return {
    id: saved.source
      ? saved.source.generationId + ":" + category + ":" + saved.source.index
      : "bookmark:" + saved.id,
    bookmarkId: saved.id,
    country: saved.country,
    category,
    name: saved.place.place_name,
    tags: [...saved.place.tags],
    description: saved.place.description,
    personalisedReason: saved.place.personalised_reason,
    ...(saved.source ? { source: saved.source } : {}),
    ...(category ? { imageUrl: "/images/recommendations/" + category + ".svg" } : {}),
  };
}
type CollectionState = Library & {
  sessionError?: string;
  bookmarks: ReadonlyMap<string, PlaceRecommendation>;
  setView: (view: RecommendationView) => void;
  toggleBookmark: (place: PlaceRecommendation) => Promise<boolean>;
  selectGeneration: (id: string) => void;
  refreshLibrary: () => void;
  setCountry: (country: string) => void;
  cancelSave: () => void;
  confirmSave: () => void;
  retryRemoval: () => void;
};
const CollectionContext = createContext<CollectionState | null>(null);

export function RecommendationCollectionProvider({ children }: { children: ReactNode }) {
  const session = useRecommendationSession();
  const snapshot = useRecommendationSnapshot();
  const { ownerId } = snapshot;
  const epoch = session.identityVersion();
  const [library, setLibrary] = useState(() => empty(ownerId, epoch));
  const [revision, setRevision] = useState(0);
  const [recovery, setRecovery] = useState<{ epoch: number; message: string } | null>(null);
  const readSerial = useRef(0);
  const selectionSerial = useRef(0);
  const mutation = useRef(false);
  const mutationSerial = useRef(0);
  const reads = useRef<AbortController | null>(null);
  const selections = useRef<AbortController | null>(null);
  let scoped = library;
  if (library.ownerId !== ownerId || library.epoch !== epoch) {
    scoped = empty(ownerId, epoch);
    setLibrary(scoped); // Discard copies without remounting the existing generation experience.
  }
  function live() {
    return session.getSnapshot().ownerId === ownerId && session.identityVersion() === epoch;
  }
  function update(change: (current: Library) => Library) {
    if (!live()) return;
    setLibrary((current) =>
      current.ownerId === ownerId && current.epoch === epoch ? change(current) : current,
    );
  }
  function identityFailure(error: unknown) {
    if (live() && (error instanceof SessionLost || error instanceof IdentityChanged)) {
      session.verifyIdentity(null);
      // Invalidating an in-flight main read also invalidates its error response.
      // Carry the verified failure to the existing explicit read-only recovery UI.
      setRecovery({ epoch: session.identityVersion(), message: error.message });
      return true;
    }
    return false;
  }
  function refreshLibrary() {
    setRevision((current) => current + 1);
  }

  // Reset the mutation gate before starting reads for a newly verified scope.
  useEffect(() => {
    mutation.current = false;
    mutationSerial.current++;
    return () => {
      reads.current?.abort();
      selections.current?.abort();
    };
  }, [ownerId, epoch]);

  useEffect(() => {
    if (!ownerId) return;
    if (mutation.current) return;
    const controller = new AbortController();
    reads.current = controller;
    const ticket = ++readSerial.current;
    void Promise.allSettled([
      api.readHistory(ownerId, controller.signal),
      api.readBookmarks(ownerId, controller.signal),
    ]).then(([history, bookmarks]) => {
      if (controller.signal.aborted || ticket !== readSerial.current || !live()) return;
      for (const result of [history, bookmarks])
        if (result.status === "rejected" && identityFailure(result.reason)) return;
      update((current) => {
        const next = { ...current };
        if (history.status === "fulfilled") {
          next.history = history.value.history;
          next.historyLoaded = true;
          next.historyError = undefined;
          const selectedMetadata =
            current.selected && next.history.find(({ id }) => id === current.selected?.id);
          if (current.selected && selectedMetadata)
            next.selected = { ...current.selected, ...selectedMetadata };
          if (current.selected && !next.history.some(({ id }) => id === current.selected?.id)) {
            next.missing = [...new Set([...current.missing, current.selected.id])];
            next.selected = null;
            next.selectionError =
              "The selected collection is no longer retained. Choose another from History.";
          }
        } else next.historyError = "We couldn’t load recommendation history. Please try again.";
        if (bookmarks.status === "fulfilled") {
          next.saved = bookmarks.value.bookmarks;
          next.bookmarksLoaded = true;
          next.bookmarkError = undefined;
          if (current.retryDelete && !next.saved.some(({ id }) => id === current.retryDelete)) {
            next.retryDelete = undefined;
            next.mutationError = undefined;
          }
          const draftSource = current.draft?.place.source;
          if (
            draftSource &&
            next.saved.some(
              (saved) => saved.source && occurrenceKey(saved.source) === occurrenceKey(draftSource),
            )
          ) {
            next.draft = null;
          }
        } else next.bookmarkError = "We couldn’t load your bookmarks. Please try again.";
        return next;
      });
    });
    return () => controller.abort();
    // Scope/return/completion changes re-read authoritative state, never generate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId, epoch, snapshot.refresh, snapshot.request?.resolvedGenerationId, revision]);

  function setView(view: RecommendationView) {
    update((current) => ({ ...current, view }));
  }
  async function selectGeneration(id: string) {
    if (!ownerId || !live()) return;
    selections.current?.abort();
    reads.current?.abort();
    readSerial.current++;
    const controller = new AbortController();
    selections.current = controller;
    const ticket = ++selectionSerial.current;
    update((current) => ({
      ...current,
      selecting: id,
      view: "recommendations",
      historyError: undefined,
      selectionError: undefined,
    }));
    try {
      const result = await api.readSelectedHistory(ownerId, id, controller.signal);
      if (!live() || controller.signal.aborted || ticket !== selectionSerial.current) return;
      if (!result.recommendation) {
        update((current) => ({
          ...current,
          selecting: null,
          selected: null,
          missing: [...new Set([...current.missing, id])],
          selectionError: "This collection is no longer retained. Choose another from History.",
        }));
        refreshLibrary();
      } else {
        if (result.recommendation.id !== id) throw new Error("Unexpected selected collection");
        update((current) => ({
          ...current,
          selected: result.recommendation,
          selecting: null,
          missing: current.missing.filter((missing) => missing !== id),
        }));
      }
    } catch (error) {
      if (
        !live() ||
        controller.signal.aborted ||
        ticket !== selectionSerial.current ||
        identityFailure(error)
      )
        return;
      update((current) => ({
        ...current,
        selecting: null,
        selectionError: "We couldn’t load that collection. Choose it again or retry History.",
      }));
    } finally {
      if (live() && !controller.signal.aborted && ticket === selectionSerial.current)
        refreshLibrary();
    }
  }
  async function remove(id: string) {
    if (!ownerId || !live() || mutation.current) return false;
    mutation.current = true;
    const ticket = ++mutationSerial.current;
    reads.current?.abort();
    readSerial.current++;
    update((current) => ({
      ...current,
      busy: "delete",
      mutationError: undefined,
      retryDelete: undefined,
    }));
    try {
      await api.removeBookmark(ownerId, id, new AbortController().signal);
      update((current) => ({
        ...current,
        saved: current.saved.filter((saved) => saved.id !== id),
      }));
      return live();
    } catch (error) {
      if (!identityFailure(error))
        update((current) => ({
          ...current,
          mutationError: "We couldn’t confirm removal. Retry to remove this bookmark.",
          retryDelete: id,
        }));
      return false;
    } finally {
      if (ticket === mutationSerial.current) mutation.current = false;
      update((current) => ({ ...current, busy: null }));
      if (live()) refreshLibrary();
    }
  }
  async function toggleBookmark(place: PlaceRecommendation) {
    if (!ownerId || !live() || mutation.current || !scoped.bookmarksLoaded) return false;
    const saved = scoped.saved.find(
      (saved) =>
        saved.id === place.bookmarkId ||
        (place.source &&
          saved.source &&
          occurrenceKey(saved.source) === occurrenceKey(place.source)),
    );
    if (saved) return remove(saved.id);
    if (!place.source) return false;
    const destinations =
      scoped.history.find(({ id }) => id === place.source?.generationId)?.destinations ?? [];
    update((current) => ({
      ...current,
      draft: { place, country: destinations.length === 1 ? destinations[0] : "" },
    }));
    return false;
  }
  function setCountry(country: string) {
    update((current) => ({
      ...current,
      draft: current.draft ? { ...current.draft, country, error: undefined } : null,
    }));
  }
  function cancelSave() {
    if (!mutation.current) update((current) => ({ ...current, draft: null }));
  }
  async function confirmSave() {
    const draft = scoped.draft;
    if (!ownerId || !draft?.place.source || !live() || mutation.current) return;
    mutation.current = true;
    const ticket = ++mutationSerial.current;
    reads.current?.abort();
    readSerial.current++;
    update((current) => ({
      ...current,
      busy: "save",
      draft: current.draft ? { ...current.draft, error: undefined } : null,
    }));
    try {
      const result = await api.saveBookmark(
        ownerId,
        {
          country: draft.country,
          source: draft.place.source,
          place: {
            place_name: draft.place.name,
            tags: [...draft.place.tags],
            description: draft.place.description,
            personalised_reason: draft.place.personalisedReason ?? "",
          },
        },
        new AbortController().signal,
      );
      update((current) => ({
        ...current,
        draft: null,
        saved: [
          ...current.saved.filter((saved) => saved.id !== result.bookmark.id),
          result.bookmark,
        ],
      }));
    } catch (error) {
      if (!identityFailure(error))
        update((current) => ({
          ...current,
          draft: current.draft
            ? {
                ...current.draft,
                error:
                  error instanceof api.EvictedRecommendation
                    ? error.message
                    : "We couldn’t confirm saving. Retry safely without adding another copy.",
                unavailable: error instanceof api.EvictedRecommendation,
              }
            : null,
        }));
    } finally {
      if (ticket === mutationSerial.current) mutation.current = false;
      update((current) => ({ ...current, busy: null }));
      if (live()) refreshLibrary();
    }
  }
  const bookmarks = new Map(
    scoped.saved.map((saved) => {
      const card = cardFromBookmark(saved);
      return [card.id, card] as const;
    }),
  );
  return (
    <CollectionContext.Provider
      value={{
        ...scoped,
        sessionError: !ownerId && recovery?.epoch === epoch ? recovery.message : undefined,
        bookmarks,
        setView,
        toggleBookmark,
        selectGeneration: (id) => {
          void selectGeneration(id);
        },
        refreshLibrary,
        setCountry,
        cancelSave,
        confirmSave: () => {
          void confirmSave();
        },
        retryRemoval: () => {
          if (scoped.retryDelete) void remove(scoped.retryDelete);
        },
      }}
    >
      {children}
    </CollectionContext.Provider>
  );
}
export function useRecommendationCollections() {
  const value = useContext(CollectionContext);
  if (!value) throw new Error("Recommendation collections require their page provider.");
  return value;
}
