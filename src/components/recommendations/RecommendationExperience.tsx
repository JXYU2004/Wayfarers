"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { JourneyNavigation } from "@/components/navigation/JourneyNavigation";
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
import type { WorkflowIntent, WorkflowState } from "@/lib/recommendations/generation-workflow";
import type { RefreshReason, RequestScope } from "@/lib/recommendations/request-session";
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
  useRecommendationWorkflow,
} from "./RecommendationRequestProvider";
import { RecommendationDashboard } from "./RecommendationDashboard";
import { useRecommendationCollections } from "./RecommendationCollectionProvider";
import styles from "./recommendations.module.css";

type ProfileState =
  | { kind: "loading" }
  | { kind: "loaded"; ownerId: string; preferences: RecommendationPreferences; error?: string }
  | { kind: "missing" }
  | { kind: "error"; message: string };
type DisplayState =
  | { kind: "loading" }
  | { kind: "loaded"; ownerId: string; result: CompletedRecommendation | null; error?: string }
  | { kind: "error"; message: string };
type ReadMode = "all" | "profile" | "status" | "generate";

const requestMessages: Record<RecommendationRequestState["kind"], string> = {
  checking: "Checking recommendations…",
  "missing-profile":
    "Your saved trip preferences are unavailable. Open Trip preferences to check your profile.",
  "generation-required": "Your trip preferences are saved. Recommendations are not ready yet.",
  "in-progress": "Recommendations for your saved trip preferences are in progress.",
  cancelled: "We couldn’t generate recommendations. Your trip preferences are still saved.",
  ready: "Recommendations ready.",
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
  const [cancelling, setCancelling] = useState<RequestScope | null>(null);
  // A ref updates immediately and survives renders; a local boolean would reset.
  // This blocks duplicate submissions while cancelling state updates the controls.
  const cancellationPending = useRef(false);
  const workflow = useRecommendationWorkflow();
  const [attempt, setAttempt] = useState({ revision: 0, mode: "all" as ReadMode });
  const lastRead = useRef<{ revision: number; refresh: number } | null>(null);
  const pathname = usePathname();
  const session = useRecommendationSession();
  const snapshot = useRecommendationSnapshot();
  const { sessionError } = useRecommendationCollections();

  // On returning to an already-open recommendations page, request a backend recheck for changes made while away.
  useEffect(() => {
    if (pathname !== "/recommendations") return;
    let away = document.visibilityState !== "visible" || !document.hasFocus();
    const returned = () => {
      if (!away || document.visibilityState !== "visible") return;
      away = false;
      session.reconcile();
    };
    const left = () => {
      away = true;
    };
    const visibility = () => {
      if (document.visibilityState === "visible") returned();
      else left();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) session.reconcile();
    };
    window.addEventListener("blur", left);
    window.addEventListener("focus", returned);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pageshow", restored);
    return () => {
      window.removeEventListener("blur", left);
      window.removeEventListener("focus", returned);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pageshow", restored);
    };
  }, [pathname, session]);

  // On page entry, confirmed saves, returns or retries, load the required data and run the recommendation workflow.
  useEffect(() => {
    if (pathname !== "/recommendations") return;
    const controller = new AbortController();
    const previous = lastRead.current;
    const refreshed = previous?.refresh !== snapshot.refresh;
    // A preserved effect/route can resume without changing either counter.
    let reason: RefreshReason | "retry" = "return";
    if (!previous) reason = workflow.hasVisited() ? "return" : snapshot.refreshReason;
    else if (refreshed) reason = snapshot.refreshReason;
    else if (previous.revision !== attempt.revision) reason = "retry";
    let rechecking = reason === "return";
    let mode: ReadMode = rechecking || refreshed ? "all" : attempt.mode;
    let intent: WorkflowIntent = "check";
    if (mode === "generate") intent = "retry";
    else if (rechecking) intent = "reconcile";
    else if (refreshed || attempt.revision === 0) intent = "automatic";
    const previousCompletion = session.getSnapshot().request?.completedRequestId;
    const inspection = session.startRead();
    let readTicket = inspection;
    const signal = () => controller.signal;
    let reReadsRemaining = 1;
    const noReReadsRemaining = new Error(
      "We couldn’t confirm the latest saved trip while loading. Please retry loading recommendations.",
    );
    // Share one extra read across loading and completion refreshes.
    async function readAgain() {
      if (reReadsRemaining === 0) throw noReReadsRemaining;
      reReadsRemaining--;
      await load();
    }
    function displayFailed(text: string) {
      setDisplay((current) =>
        rechecking && current.kind === "loaded" && current.ownerId === session.getSnapshot().ownerId
          ? { ...current, error: text }
          : { kind: "error", message: text },
      );
    }
    async function load() {
      await Promise.resolve();
      // Check before fetching to avoid starting requests for an outdated operation.
      if (controller.signal.aborted || !session.current(readTicket)) return;
      const loadsContent = mode === "all";
      lastRead.current = { revision: attempt.revision, refresh: snapshot.refresh };
      if (mode === "all" && !rechecking) {
        setDisplay({ kind: "loading" });
        setProfile({ kind: "loading" });
      }
      setRequestError(null);
      if (!rechecking) setWork(null);
      // Read the request BEFORE the Form/content, so the final status can detect a save in between.
      const [status] = await Promise.allSettled([readStatus(signal())]);
      // Recheck after waiting: a newer refresh or identity change may have invalidated this read.
      if (controller.signal.aborted || !session.current(readTicket)) return;
      // Display does not require a current Form or quota. Each response remains independent.
      const [saved, content] = await Promise.allSettled([
        mode !== "status" ? readProfile(signal()) : Promise.resolve(undefined),
        loadsContent ? readContent(signal()) : Promise.resolve(undefined),
      ]);
      // Check again before using the responses; this operation may have become outdated while waiting.
      if (controller.signal.aborted || !session.current(readTicket)) return;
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
      const owned = ownerId ? session.identify(readTicket, ownerId) : null;
      // Initial owner verification changes the ticket; carry that verified ticket into a re-read.
      if (owned) readTicket = owned;
      // Apply the Form only after the request comparison below. Read failures may still
      // show independently verified preferences, but cannot resolve or generate a request.
      function updateProfile() {
        if (mode === "status") return;
        if (saved.status === "rejected") {
          const text = message(
            saved.reason,
            saved.reason instanceof Error && saved.reason.name === "TimeoutError"
              ? "Loading your saved profile took too long. Please try again."
              : "We couldn’t load your saved profile. Please try again.",
          );
          setProfile((current) =>
            rechecking &&
            current.kind === "loaded" &&
            current.ownerId === session.getSnapshot().ownerId
              ? { ...current, error: text }
              : { kind: "error", message: text },
          );
        } else if (savedProfile)
          setProfile({
            kind: "loaded",
            ownerId: savedProfile.id,
            preferences: preferencesFromSavedProfile(savedProfile),
          });
        else setProfile({ kind: "missing" });
      }
      if (!owned) {
        updateProfile();
        const previousOwner = session.getSnapshot().ownerId;
        if (previousOwner) session.failed({ ...readTicket, ownerId: previousOwner });
        const error = status.status === "rejected" ? status.reason : null;
        const text = message(
          error,
          "We couldn’t check your saved recommendations. Please try again.",
        );
        setRequestError(text);
        if (loadsContent) displayFailed(text);
        return;
      }
      if (savedProfile && savedProfile.id !== owned.ownerId) {
        setProfile({ kind: "error", message: changedMessage });
        setDisplay({ kind: "error", message: changedMessage });
        return;
      }
      let displayReadSettled = !loadsContent;
      try {
        // Reuse #52's observation fence and fresh owner/request proof after a content read.
        // Status/profile-only retries never load content or touch a saved result's LRU.
        const proof =
          mode !== "status" || status.status === "rejected"
            ? await readStatus(signal())
            : status.value;
        if (controller.signal.aborted || !session.current(owned)) return;
        if (proof.ownerId !== owned.ownerId) {
          session.verifyIdentity(proof.ownerId);
          setProfile({ kind: "error", message: changedMessage });
          setDisplay({ kind: "error", message: changedMessage });
          return;
        }
        const beforeRequest =
          status.status === "fulfilled" && status.value.resolution.kind !== "missing-profile"
            ? status.value.resolution.requestId
            : null;
        const afterRequest =
          proof.resolution.kind === "missing-profile" ? null : proof.resolution.requestId;
        // A missing first status cannot prove which request the Form belonged to either.
        if (status.status === "rejected" || beforeRequest !== afterRequest) {
          // Keep the newly verified status even if the following re-read fails.
          session.confirm(owned, proof);
          return await readAgain();
        }

        updateProfile();
        session.confirm(owned, proof);
        if (loadsContent) {
          if (content.status === "rejected")
            displayFailed(
              message(
                content.reason,
                "Loading your saved recommendations took too long or failed. Please try again.",
              ),
            );
          else
            setDisplay({ kind: "loaded", ownerId: proof.ownerId, result: content.value ?? null });
          displayReadSettled = true;
        }
        // Opening/saved-change refresh may start work. Every explicit read retry
        // stays non-generating; generation retry first obtains fresh proof/profile.
        const completedDuringRead =
          loadsContent &&
          proof.resolution.kind === "ready" &&
          status.status === "fulfilled" &&
          (status.value.resolution.kind !== "ready" ||
            status.value.resolution.recommendation.id !== proof.resolution.recommendation.id) &&
          (content.status !== "fulfilled" ||
            content.value?.id !== proof.resolution.recommendation.id);
        session.finishRead(inspection);
        await workflow.run({
          session,
          ticket: owned,
          proof,
          hasProfile: Boolean(savedProfile && savedProfile.id === proof.ownerId),
          intent,
          refreshReady:
            completedDuringRead ||
            (!loadsContent &&
              proof.resolution.kind === "ready" &&
              previousCompletion !== proof.resolution.requestId),
          signal: controller.signal,
          onState: setWork,
          onMissingProfile: () => setProfile({ kind: "missing" }),
          onComplete: async () => {
            // Always reselect newest-created content; never render a POST payload directly.
            const completion = session.getSnapshot().request;
            try {
              const result = await readContent(signal());
              const current = await readStatus(signal());
              if (controller.signal.aborted || !session.current(owned)) return;
              if (current.ownerId !== owned.ownerId) {
                session.verifyIdentity(current.ownerId);
                throw new IdentityChanged(changedMessage);
              }
              // The owner may be unchanged while a different save or completion superseded this one.
              // Reuse return rechecking: keep visible content and follow the newer saved request.
              if (
                current.resolution.kind !== "ready" ||
                current.resolution.requestId !== completion?.currentRequestId ||
                current.resolution.recommendation.id !== completion.resolvedGenerationId
              ) {
                session.confirm(owned, current);
                rechecking = true;
                mode = "all";
                intent = "reconcile";
                await readAgain();
                return;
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
        if (error === noReReadsRemaining && mode !== "status")
          setProfile((current) =>
            current.kind === "loaded" && current.ownerId === owned.ownerId
              ? { ...current, error: noReReadsRemaining.message }
              : { kind: "error", message: noReReadsRemaining.message },
          );
        else updateProfile();
        session.failed(owned);
        setWork(null);
        const text = message(
          error,
          "We couldn’t check your saved recommendations. Please try again.",
        );
        setRequestError(text);
        if (!displayReadSettled) displayFailed(text);
      }
    }
    void load().finally(() => session.finishRead(inspection));
    return () => controller.abort();
  }, [attempt, pathname, session, snapshot.refresh, snapshot.refreshReason, workflow]);

  function retry(mode: ReadMode) {
    setAttempt((current) => ({ revision: current.revision + 1, mode }));
  }
  async function cancelGeneration() {
    const scope = session.captureRequest();
    // Ignore missing requests, duplicate submissions or work that cannot be cancelled.
    if (!scope || cancellationPending.current || !workflow.canCancel(scope)) return;
    cancellationPending.current = true;
    setCancelling(scope);
    setRequestError(null);
    try {
      // Confirmed cancellation: the workflow sets failure/retry state and notifies other tabs.
      const cancelled = await workflow.cancel(session, scope);
      const current = session.captureRequest();
      // Discard the response if the owner, request or session changed while waiting.
      if (
        current?.ownerId !== scope.ownerId ||
        current.requestId !== scope.requestId ||
        current.epoch !== scope.epoch
      )
        return;
      if (!cancelled) {
        // Not confirmed: warn and recheck the backend for the current work status.
        setRequestError(
          "Cancellation was not confirmed. Check recommendation status before trying again.",
        );
        session.reconcile();
      }
    } catch (error) {
      const current = session.captureRequest();
      // Discard errors from an outdated owner, request or session too.
      if (
        current?.ownerId !== scope.ownerId ||
        current.requestId !== scope.requestId ||
        current.epoch !== scope.epoch
      )
        return;
      // Current-request error: invalidate a lost identity and show the error message.
      if (error instanceof SessionLost) session.verifyIdentity(null);
      setRequestError(
        message(
          error,
          "We couldn’t confirm cancellation. Check recommendation status before trying again.",
        ),
      );
    } finally {
      // Every case releases the submission guard and clears the pending UI state.
      cancellationPending.current = false;
      setCancelling(null);
    }
  }
  if (sessionError)
    return (
      <RecommendationDashboard
        recommendations={[]}
        collection={null}
        preferences={unavailablePreferences}
        profileNotice={{ message: sessionError, onRetry: () => retry("all") }}
      />
    );
  if (display.kind === "loading")
    return (
      <main className={styles.loading} aria-busy="true">
        <div className={styles.loadingNavigation}>
          <JourneyNavigation current="places" />
        </div>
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
  const scope = session.captureRequest();
  const canCancel = scope && workflow.canCancel(scope);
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
              compact: !requestError && !ownedWork && !pending,
              onCancel: canCancel ? cancelGeneration : undefined,
              cancelling:
                cancelling?.ownerId === scope?.ownerId &&
                cancelling?.requestId === scope?.requestId &&
                Boolean(cancelling),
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
        ownedProfile && !profile.error
          ? undefined
          : {
              message:
                profile.kind === "loaded" && profile.error
                  ? profile.error
                  : profile.kind === "missing"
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
