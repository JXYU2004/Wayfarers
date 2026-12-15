"use client";

import { useEffect, useRef, useState } from "react";
import type { CompletedRecommendation } from "@/modules/recommendations/read-contract";
import {
  readProfile,
  readStatus,
  readContent,
  SessionLost,
  IdentityChanged,
  lostMessage,
  changedMessage,
} from "@/lib/recommendations/client-api";
import {
  RecommendationGenerationWorkflow,
  type WorkflowState,
} from "@/lib/recommendations/generation-workflow";
import {
  preferencesFromSavedProfile,
  unavailablePreferences,
} from "@/lib/recommendations/preferences";
import { recommendationsFromResult } from "@/lib/recommendations/results";
import type { RecommendationRequestState } from "@/lib/recommendations/request-state";
import type { RecommendationPreferences } from "@/types/recommendations";
import {
  useRecommendationSession,
  useRecommendationSnapshot,
} from "./RecommendationRequestProvider";
import { RecommendationDashboard } from "./RecommendationDashboard";
import styles from "./recommendations.module.css";

type ProfileState =
  | { kind: "loading" }
  | { kind: "loaded"; ownerId: string; preferences: RecommendationPreferences }
  | { kind: "missing" }
  | { kind: "error"; message: string };
type DisplayState =
  | { kind: "loading" }
  | { kind: "loaded"; ownerId: string; result: CompletedRecommendation | null; error?: string }
  | { kind: "error"; message: string };
type ReadMode = "all" | "profile" | "status" | "generate";

const requestMessages: Record<RecommendationRequestState["kind"], string> = {
  checking: "Checking recommendations for your saved trip preferences…",
  "missing-profile":
    "Your saved trip preferences are unavailable. Open Trip preferences to check your profile.",
  "generation-required": "Your trip preferences are saved. Recommendations are not ready yet.",
  "in-progress": "Recommendations for your saved trip preferences are in progress.",
  ready: "Completed recommendations were found for your saved trip preferences.",
  "lookup-failed": "We couldn’t check your saved recommendations. Please try again.",
  "generation-failed": "Recommendations for your latest saved trip preferences are still pending.",
  "allowance-exhausted":
    "Recommendations for your latest saved trip preferences are still pending.",
};

function message(error: unknown, fallback: string) {
  return error instanceof Error && !["TypeError", "TimeoutError"].includes(error.name)
    ? error.message
    : fallback;
}

export function RecommendationExperience() {
  const [profile, setProfile] = useState<ProfileState>({ kind: "loading" });
  const [display, setDisplay] = useState<DisplayState>({ kind: "loading" });
  const [requestError, setRequestError] = useState<string | null>(null);
  const [work, setWork] = useState<WorkflowState | null>(null);
  const [workflow] = useState(() => new RecommendationGenerationWorkflow());
  const [attempt, setAttempt] = useState({ revision: 0, mode: "all" as ReadMode });
  const lastRefresh = useRef<number | undefined>(undefined);
  const session = useRecommendationSession();
  const snapshot = useRecommendationSnapshot();

  useEffect(() => {
    const controller = new AbortController();
    const refreshed = lastRefresh.current !== snapshot.refresh;
    const mode = refreshed ? "all" : attempt.mode;
    const automatic = refreshed || attempt.revision === 0;
    lastRefresh.current = snapshot.refresh;
    const previousCompletion = session.getSnapshot().request?.completedRequestId;
    const inspection = session.start();
    const signal = () => controller.signal;
    async function load() {
      await Promise.resolve();
      if (controller.signal.aborted) return;
      if (mode === "all") {
        setDisplay({ kind: "loading" });
        setProfile({ kind: "loading" });
      }
      setRequestError(null);
      setWork(null);
      // Display does not require a current Form or quota. Each response remains independent.
      const [status, saved, content] = await Promise.allSettled([
        readStatus(signal()),
        mode !== "status" ? readProfile(signal()) : Promise.resolve(undefined),
        mode === "all" ? readContent(signal()) : Promise.resolve(undefined),
      ]);
      if (controller.signal.aborted || !session.current(inspection)) return;
      const lost = [status, saved, content].some(
        (result) => result.status === "rejected" && result.reason instanceof SessionLost,
      );
      if (lost) {
        session.verifyIdentity(null);
        setProfile({ kind: "error", message: lostMessage });
        setDisplay({ kind: "error", message: lostMessage });
        return;
      }
      const savedProfile = saved.status === "fulfilled" ? saved.value : undefined;
      const ownerId = status.status === "fulfilled" ? status.value.ownerId : savedProfile?.id;
      const owned = ownerId ? session.identify(inspection, ownerId) : null;
      if (mode !== "status") {
        if (saved.status === "rejected")
          setProfile({
            kind: "error",
            message: message(
              saved.reason,
              saved.reason instanceof Error && saved.reason.name === "TimeoutError"
                ? "Loading your saved profile took too long. Please try again."
                : "We couldn’t load your saved profile. Please try again.",
            ),
          });
        else if (savedProfile)
          setProfile({
            kind: "loaded",
            ownerId: savedProfile.id,
            preferences: preferencesFromSavedProfile(savedProfile),
          });
        else setProfile({ kind: "missing" });
      }
      if (!owned) {
        const previousOwner = session.getSnapshot().ownerId;
        if (previousOwner) session.failed({ ...inspection, ownerId: previousOwner });
        const error = status.status === "rejected" ? status.reason : null;
        const text = message(
          error,
          "We couldn’t check your saved recommendations. Please try again.",
        );
        setRequestError(text);
        if (mode === "all") setDisplay({ kind: "error", message: text });
        return;
      }
      if (savedProfile && savedProfile.id !== owned.ownerId) {
        setProfile({ kind: "error", message: changedMessage });
        setDisplay({ kind: "error", message: changedMessage });
        return;
      }
      let displayReadSettled = mode !== "all";
      try {
        // Reuse #52's observation fence and fresh owner/request proof after a content read.
        // Status/profile-only retries never load content or touch a saved result's LRU.
        const proof =
          mode === "all" || status.status === "rejected"
            ? await readStatus(signal())
            : status.value;
        if (controller.signal.aborted || !session.current(owned)) return;
        if (proof.ownerId !== owned.ownerId) {
          session.verifyIdentity(proof.ownerId);
          setProfile({ kind: "error", message: changedMessage });
          setDisplay({ kind: "error", message: changedMessage });
          return;
        }
        session.confirm(owned, proof);
        if (mode === "all") {
          if (content.status === "rejected")
            setDisplay({
              kind: "error",
              message: message(
                content.reason,
                "Loading your saved recommendations took too long or failed. Please try again.",
              ),
            });
          else
            setDisplay({ kind: "loaded", ownerId: proof.ownerId, result: content.value ?? null });
          displayReadSettled = true;
        }
        // Opening/saved-change refresh may start work. Every explicit read retry
        // stays non-generating; generation retry first obtains fresh proof/profile.
        const completedDuringRead =
          mode === "all" &&
          proof.resolution.kind === "ready" &&
          status.status === "fulfilled" &&
          status.value.resolution.kind !== "ready" &&
          (content.status !== "fulfilled" ||
            content.value?.id !== proof.resolution.recommendation.id);
        await workflow.run({
          session,
          ticket: owned,
          proof,
          hasProfile: Boolean(savedProfile && savedProfile.id === proof.ownerId),
          intent: mode === "generate" ? "retry" : automatic ? "automatic" : "check",
          refreshReady:
            completedDuringRead ||
            (mode !== "all" &&
              proof.resolution.kind === "ready" &&
              previousCompletion !== proof.resolution.requestId),
          signal: controller.signal,
          onState: setWork,
          onMissingProfile: () => setProfile({ kind: "missing" }),
          onComplete: async () => {
            // Always reselect newest-created content; never render a POST payload directly.
            try {
              const result = await readContent(signal());
              const current = await readStatus(signal());
              if (controller.signal.aborted || !session.current(owned)) return;
              if (current.ownerId !== owned.ownerId) {
                session.verifyIdentity(current.ownerId);
                throw new IdentityChanged(changedMessage);
              }
              session.confirm(owned, current);
              setDisplay({ kind: "loaded", ownerId: current.ownerId, result });
            } catch (error) {
              if (error instanceof SessionLost || error instanceof IdentityChanged) throw error;
              if (!controller.signal.aborted && session.current(owned))
                setDisplay((current) => {
                  const text = message(
                    error,
                    "We couldn’t load your saved recommendations. Please try again.",
                  );
                  return current.kind === "loaded"
                    ? { ...current, error: text }
                    : { kind: "error", message: text };
                });
            }
          },
        });
      } catch (error) {
        if (error instanceof IdentityChanged && !controller.signal.aborted) {
          setProfile({ kind: "error", message: changedMessage });
          setDisplay({ kind: "error", message: changedMessage });
          return;
        }
        if (controller.signal.aborted || !session.current(owned)) return;
        if (error instanceof SessionLost) {
          session.verifyIdentity(null);
          setProfile({ kind: "error", message: lostMessage });
          setDisplay({ kind: "error", message: lostMessage });
          return;
        }
        session.failed(owned);
        setWork(null);
        const text = message(
          error,
          "We couldn’t check your saved recommendations. Please try again.",
        );
        setRequestError(text);
        if (!displayReadSettled) setDisplay({ kind: "error", message: text });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, session, snapshot.refresh, workflow]);

  function retry(mode: ReadMode) {
    setAttempt((current) => ({ revision: current.revision + 1, mode }));
  }
  if (display.kind === "loading")
    return (
      <main className={styles.loading} aria-busy="true">
        <p role="status">Opening your discoveries…</p>
      </main>
    );

  const ownedProfile = profile.kind === "loaded" && profile.ownerId === snapshot.ownerId;
  const preferences = ownedProfile ? profile.preferences : unavailablePreferences;
  const ownedDisplay = display.kind === "loaded" && display.ownerId === snapshot.ownerId;
  const collection = ownedDisplay ? display.result : null;
  const ownedWork =
    work &&
    work.scope.ownerId === snapshot.ownerId &&
    work.scope.requestId === snapshot.request?.currentRequestId
      ? work
      : null;
  const busy = ownedWork?.kind === "generating" || ownedWork?.kind === "following";
  const recommendations = collection ? recommendationsFromResult(collection) : [];
  const pending =
    snapshot.request && !["checking", "missing-profile", "ready"].includes(snapshot.request.kind);
  return (
    <RecommendationDashboard
      key={`${snapshot.ownerId}:${preferences.source}:${preferences.favourites.join(",")}`}
      recommendations={recommendations}
      collection={collection}
      preferences={preferences}
      collectionNotice={
        display.kind === "error" &&
        (requestError === display.message ||
          (profile.kind === "error" && profile.message === display.message))
          ? undefined
          : display.kind === "loaded" && display.error
            ? { message: display.error, onRetry: () => retry("all") }
            : display.kind === "error"
              ? { message: display.message, onRetry: () => retry("all") }
              : !ownedDisplay
                ? { message: changedMessage, onRetry: () => retry("all") }
                : !collection && busy
                  ? undefined
                  : !collection
                    ? { message: "No saved recommendations were found for this browser." }
                    : recommendations.length === 0
                      ? {
                          message:
                            "This saved collection contains no places. Review your Trip preferences or explore another interest.",
                        }
                      : undefined
      }
      requestNotice={
        snapshot.ownerId && !(display.kind === "error" && display.message === changedMessage)
          ? {
              message:
                (requestError ??
                  (ownedWork
                    ? ownedWork.message +
                      (ownedWork.kind === "quota"
                        ? ownedWork.resetAt
                          ? ` Next allowance reset: ${new Date(ownedWork.resetAt).toLocaleString()}.`
                          : " The next reset time is unavailable. Check status before trying again."
                        : "")
                    : requestMessages[snapshot.request?.kind ?? "checking"])) +
                (collection && pending
                  ? " The collection shown does not include your latest saved changes."
                  : ""),
              busy,
              onRetry: requestError
                ? () => retry(ownedDisplay ? "status" : "all")
                : ownedWork && !busy
                  ? () =>
                      retry(["failure", "retry"].includes(ownedWork.kind) ? "generate" : "status")
                  : undefined,
              retryLabel: requestError
                ? undefined
                : ownedWork && ["failure", "retry"].includes(ownedWork.kind)
                  ? "Retry generating recommendations"
                  : "Check recommendation status",
            }
          : undefined
      }
      profileNotice={
        ownedProfile
          ? undefined
          : {
              message:
                profile.kind === "missing"
                  ? "No saved trip profile was found for this browser. Save your Trip preferences to use your destinations and starred interests here."
                  : profile.kind === "error"
                    ? profile.message
                    : profile.kind === "loading"
                      ? "Loading your saved trip preferences…"
                      : changedMessage,
              onRetry:
                profile.kind === "error" || profile.kind === "loaded"
                  ? () => retry(ownedDisplay ? "profile" : "all")
                  : undefined,
            }
      }
    />
  );
}
