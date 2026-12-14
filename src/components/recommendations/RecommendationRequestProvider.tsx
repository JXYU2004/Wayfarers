"use client";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { RecommendationRequestSession } from "@/lib/recommendations/request-session";
import { watchBrowserIdentity } from "@/lib/supabase/client";

const RequestContext = createContext<RecommendationRequestSession | null>(null);
export function RecommendationRequestProvider({ children }: { children: ReactNode }) {
  const [session] = useState(() => new RecommendationRequestSession());
  useEffect(() => watchBrowserIdentity((ownerId) => session.identityHint(ownerId)), [session]);
  return <RequestContext.Provider value={session}>{children}</RequestContext.Provider>;
}
export function useRecommendationSession() {
  const session = useContext(RequestContext);
  if (!session) throw new Error("RecommendationRequestProvider is required");
  return session;
}
export function useRecommendationSnapshot() {
  const session = useRecommendationSession();
  return useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
}
