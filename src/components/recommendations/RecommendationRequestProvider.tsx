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
import { RecommendationGenerationWorkflow } from "@/lib/recommendations/generation-workflow";
import { watchBrowserIdentity } from "@/lib/supabase/client";
import { listenForRecommendationChanges } from "@/lib/recommendations/cross-tab";

const RequestContext = createContext<RecommendationRequestSession | null>(null);
const WorkflowContext = createContext<RecommendationGenerationWorkflow | null>(null);
export function RecommendationRequestProvider({ children }: { children: ReactNode }) {
  const [session] = useState(() => new RecommendationRequestSession());
  // Route returns must retain outstanding POSTs, failed attempts and paused observation budgets.
  const [workflow] = useState(() => new RecommendationGenerationWorkflow());
  useEffect(() => watchBrowserIdentity((ownerId) => session.identityHint(ownerId)), [session]);
  // On another tab's save/completion/cancellation, request-cache or notification removal,
  // or localStorage clearing, recheck the backend without trusting the hint.
  useEffect(
    () =>
      listenForRecommendationChanges((ownerId) => {
        const currentOwner = session.getSnapshot().ownerId;
        if (!ownerId || !currentOwner || ownerId === currentOwner) session.reconcile();
      }),
    [session],
  );
  return (
    <RequestContext.Provider value={session}>
      <WorkflowContext.Provider value={workflow}>{children}</WorkflowContext.Provider>
    </RequestContext.Provider>
  );
}
export function useRecommendationWorkflow() {
  const workflow = useContext(WorkflowContext);
  if (!workflow) throw new Error("RecommendationRequestProvider is required");
  return workflow;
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
