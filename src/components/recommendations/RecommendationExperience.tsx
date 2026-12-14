"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { savedProfileSchema } from "@/modules/travel-profile/contract";
import { preferencesFromSavedProfile, samplePreferences } from "@/lib/recommendations/preferences";
import {
  ownedRecommendationStatusSchema,
  recommendationResolutionSchema,
} from "@/modules/recommendations/resolution-contract";
import type { RecommendationRequestState } from "@/lib/recommendations/request-state";
import {
  useRecommendationSession,
  useRecommendationSnapshot,
} from "./RecommendationRequestProvider";
import type { PlaceRecommendation, RecommendationPreferences } from "@/types/recommendations";
import { RecommendationDashboard } from "./RecommendationDashboard";
import styles from "./recommendations.module.css";

const profileResponseSchema = z.object({ profile: savedProfileSchema.nullable() });
const errorResponseSchema = z.object({ code: z.string() });
const retrievalFailure = "We couldn’t load your saved profile. Please try again.";

type ProfileState =
  | { kind: "loading" }
  | { kind: "loaded"; ownerId: string; preferences: RecommendationPreferences }
  | { kind: "missing" }
  | { kind: "error"; message: string };

class RecommendationSessionLost extends Error {}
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

export function RecommendationExperience({
  recommendations,
}: {
  recommendations: PlaceRecommendation[];
}) {
  const [state, setState] = useState<ProfileState>({ kind: "loading" });
  const [requestError, setRequestError] = useState<string | null>(null);
  const session = useRecommendationSession();
  const snapshot = useRecommendationSnapshot();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let inspection = session.start();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    async function load() {
      await Promise.resolve();
      if (controller.signal.aborted) return;
      setState({ kind: "loading" });
      setRequestError(null);
      try {
        const response = await fetch("/api/trips", {
          cache: "no-store",
          signal,
        });
        const data: unknown = await response.json().catch(() => null);
        signal.throwIfAborted();
        if (!session.current(inspection)) return;
        if (!response.ok) {
          if (response.status === 401) session.verifyIdentity(null);
          const error = errorResponseSchema.safeParse(data);
          const code = error.success ? error.data.code : null;
          const message =
            response.status === 401
              ? "Your browser session could not be verified. Return to Trip preferences to check your session, or try again."
              : code === "DATABASE_NOT_CONFIGURED"
                ? "Saved profiles are unavailable because the database is not configured."
                : code === "AUTH_UNAVAILABLE"
                  ? "We couldn’t verify your browser session right now. Please try again."
                  : retrievalFailure;
          setState({ kind: "error", message });
          return;
        }
        const result = profileResponseSchema.safeParse(data);
        if (!result.success) {
          setState({
            kind: "error",
            message: "We couldn’t confirm your saved profile. Please try again.",
          });
          return;
        }
        if (!result.data.profile) {
          session.verifyIdentity(null);
          setState({ kind: "missing" });
          return;
        }
        if (result.data.profile) {
          const ownerId = result.data.profile.id; // Verified by the owner-scoped profile API.
          const owned = session.identify(inspection, ownerId);
          if (!owned) return;
          inspection = owned;
          setState({
            kind: "loaded",
            ownerId,
            preferences: preferencesFromSavedProfile(result.data.profile),
          });
          try {
            const resolutionSignal = AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(20_000),
            ]);
            const resolved = await fetch("/api/recommendations/resolve", {
              method: "POST",
              cache: "no-store",
              signal: resolutionSignal,
            });
            const body: unknown = await resolved.json().catch(() => null);
            resolutionSignal.throwIfAborted();
            if (!resolved.ok) {
              if (resolved.status === 401)
                throw new RecommendationSessionLost(
                  "Your browser session could not be verified. Return to Trip preferences to check your session, or try again.",
                );
              throw new Error("We couldn’t check your saved recommendations. Please try again.");
            }
            const resolution = recommendationResolutionSchema.safeParse(body);
            if (!resolution.success)
              throw new Error("We couldn’t confirm your saved recommendations. Please try again.");
            if (!session.current(owned)) return;
            // A response can outlive a save or account change. Recheck server identity
            // and the current request, without trusting cached completion or touching LRU.
            const current = await fetch("/api/recommendations/resolve", {
              cache: "no-store",
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
            });
            const currentBody: unknown = await current.json().catch(() => null);
            if (controller.signal.aborted || !session.current(owned)) return;
            if (current.status === 401)
              throw new RecommendationSessionLost(
                "Your browser session could not be verified. Return to Trip preferences to check your session, or try again.",
              );
            if (!current.ok)
              throw new Error(
                "We couldn’t check your latest saved recommendations. Please try again.",
              );
            const proof = ownedRecommendationStatusSchema.safeParse(currentBody);
            if (!proof.success)
              throw new Error(
                "We couldn’t confirm your latest saved recommendations. Please try again.",
              );
            if (proof.data.ownerId !== ownerId) {
              session.verifyIdentity(proof.data.ownerId);
              setState({
                kind: "error",
                message:
                  "Your browser identity changed. Retry to open your current profile, or return to Trip preferences.",
              });
              return;
            }
            session.confirm(owned, proof.data);
          } catch (error) {
            if (controller.signal.aborted || !session.current(owned)) return;
            if (error instanceof RecommendationSessionLost) {
              session.verifyIdentity(null);
              setState({ kind: "error", message: error.message });
              return;
            }
            session.failed(owned);
            setRequestError(
              error instanceof Error && !["TypeError", "TimeoutError"].includes(error.name)
                ? error.message
                : "We couldn’t check your saved recommendations. Please try again.",
            );
          }
        }
      } catch (error) {
        if (!controller.signal.aborted && session.current(inspection))
          setState({
            kind: "error",
            message:
              error instanceof Error && error.name === "TimeoutError"
                ? "Loading your saved profile took too long. Please try again."
                : retrievalFailure,
          });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, session, snapshot.refresh]);

  if (state.kind === "loading") {
    return (
      <main className={styles.loading} aria-busy="true">
        <p role="status">Opening your discoveries…</p>
      </main>
    );
  }

  function retry() {
    setState({ kind: "loading" });
    setAttempt((current) => current + 1);
  }

  const currentOwner = state.kind === "loaded" && state.ownerId === snapshot.ownerId;

  return (
    <RecommendationDashboard
      recommendations={recommendations}
      preferences={state.kind === "loaded" && currentOwner ? state.preferences : samplePreferences}
      requestNotice={
        state.kind === "loaded" && currentOwner
          ? {
              message: requestError ?? requestMessages[snapshot.request?.kind ?? "checking"],
              onRetry: requestError ? retry : undefined,
            }
          : undefined
      }
      profileNotice={
        state.kind === "loaded" && currentOwner
          ? undefined
          : {
              message:
                state.kind === "missing"
                  ? "No saved trip profile was found for this browser. Save your Trip preferences to use your destinations and starred interests here."
                  : state.kind === "error"
                    ? state.message
                    : "Your browser identity changed. Retry to open your current profile, or return to Trip preferences.",
              onRetry:
                state.kind === "error" || (state.kind === "loaded" && !currentOwner)
                  ? retry
                  : undefined,
            }
      }
    />
  );
}
