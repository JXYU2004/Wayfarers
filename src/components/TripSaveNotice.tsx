"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Icon } from "@/components/ui/Icon";

const SavedTripNotice = createContext<(tripName: string) => void>(() => {});

/** UI confirmation only; this context does not identify recommendation requests. */
export function TripSaveNoticeProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<{ tripName: string } | null>(null);
  const notify = useCallback((tripName: string) => setNotice({ tripName }), []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  return (
    <SavedTripNotice.Provider value={notify}>
      <div aria-live="polite">
        {notice && (
          <div className="trip-save-notice" role="status">
            <Icon name="check" size={20} />
            <p>
              Your trip has been saved as <em>{notice.tripName}</em>.
            </p>
            <button
              type="button"
              aria-label="Dismiss saved trip notification"
              onClick={() => setNotice(null)}
            >
              <Icon name="x" size={18} />
            </button>
          </div>
        )}
      </div>
      {children}
    </SavedTripNotice.Provider>
  );
}

export function useTripSaveNotice() {
  return useContext(SavedTripNotice);
}
