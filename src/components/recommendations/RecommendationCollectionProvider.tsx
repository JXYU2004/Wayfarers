"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { PlaceRecommendation, RecommendationView } from "@/types/recommendations";

interface CollectionState {
  view: RecommendationView;
  setView: (view: RecommendationView) => void;
  selectedId: string;
  setSelectedId: (id: string) => void;
  bookmarks: ReadonlyMap<string, PlaceRecommendation>;
  toggleBookmark: (place: PlaceRecommendation) => void;
}

const CollectionContext = createContext<CollectionState | null>(null);

// The page owns this in-memory library, so a saved-profile loading/retry render
// can unmount the dashboard without losing its bookmarks or history selection.
export function RecommendationCollectionProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<RecommendationView>("recommendations");
  const [selectedId, setSelectedId] = useState("sample-latest");
  const [bookmarks, setBookmarks] = useState<Map<string, PlaceRecommendation>>(() => new Map());

  function toggleBookmark(place: PlaceRecommendation) {
    setBookmarks((current) => {
      const next = new Map(current);
      if (next.has(place.id)) next.delete(place.id);
      else next.set(place.id, { ...place, tags: [...place.tags] });
      return next;
    });
  }

  return (
    <CollectionContext.Provider
      value={{ view, setView, selectedId, setSelectedId, bookmarks, toggleBookmark }}
    >
      {children}
    </CollectionContext.Provider>
  );
}

export function useRecommendationCollections() {
  const state = useContext(CollectionContext);
  if (!state) throw new Error("Recommendation collections require their page provider.");
  return state;
}
