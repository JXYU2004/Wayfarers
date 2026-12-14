"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { savedProfileSchema } from "@/modules/travel-profile/contract";
import { preferencesFromSavedProfile, samplePreferences } from "@/lib/recommendations/preferences";
import { recommendationResolutionSchema } from "@/modules/recommendations/resolution-contract";
import {
  applyRecommendationResolution,
  checkingRecommendationRequest,
  readRecommendationRequest,
  storeRecommendationRequest,
  type RecommendationRequestState,
} from "@/lib/recommendations/request-state";
import type { PlaceRecommendation, RecommendationPreferences } from "@/types/recommendations";
import { RecommendationDashboard } from "./RecommendationDashboard";
import styles from "./recommendations.module.css";

const profileResponseSchema = z.object({ profile: savedProfileSchema.nullable() });
const errorResponseSchema = z.object({ code: z.string() });
const retrievalFailure = "We couldn’t load your saved profile. Please try again.";

type ProfileState =
  | { kind: "loading" }
  | { kind: "loaded"; preferences: RecommendationPreferences }
  | { kind: "missing" }
  | { kind: "error"; message: string };

type RequestState =
  | { kind: "checking" }
  | { kind: "resolved"; request: RecommendationRequestState }
  | { kind: "error"; message: string };
const requestMessages: Record<RecommendationRequestState["kind"], string> = {
  checking: "Checking recommendations for your saved trip preferences…",
  "missing-profile":
    "Your saved trip preferences are unavailable. Open Trip preferences to check your profile.",
  "generation-required": "Your trip preferences are saved. Recommendations are not ready yet.",
  "in-progress": "Recommendations for your saved trip preferences are in progress.",
  ready: "Completed recommendations were found for your saved trip preferences.",
};

export function RecommendationExperience({
  recommendations,
}: {
  recommendations: PlaceRecommendation[];
}) {
  const [state, setState] = useState<ProfileState>({ kind: "loading" });
  const [requestState, setRequestState] = useState<RequestState>({ kind: "checking" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    async function load() {
      try {
        const response = await fetch("/api/trips", {
          cache: "no-store",
          signal,
        });
        const data: unknown = await response.json().catch(() => null);
        signal.throwIfAborted();
        if (!response.ok) {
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
        setState(
          result.data.profile
            ? { kind: "loaded", preferences: preferencesFromSavedProfile(result.data.profile) }
            : { kind: "missing" },
        );
        if (result.data.profile) {
          const ownerId = result.data.profile.id; // Verified by the owner-scoped profile API.
          const pending = checkingRecommendationRequest(
            ownerId,
            readRecommendationRequest(ownerId),
          );
          storeRecommendationRequest(pending);
          setRequestState({ kind: "checking" });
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
              throw new Error(
                resolved.status === 401
                  ? "Your browser session could not be verified. Open Trip preferences to check your session, or retry."
                  : "We couldn’t check your saved recommendations. Please try again.",
              );
            }
            const resolution = recommendationResolutionSchema.safeParse(body);
            if (!resolution.success)
              throw new Error("We couldn’t confirm your saved recommendations. Please try again.");
            const request = applyRecommendationResolution(ownerId, resolution.data, pending);
            storeRecommendationRequest(request);
            setRequestState({ kind: "resolved", request });
          } catch (error) {
            if (!controller.signal.aborted)
              setRequestState({
                kind: "error",
                message:
                  error instanceof Error && !["TypeError", "TimeoutError"].includes(error.name)
                    ? error.message
                    : "We couldn’t check your saved recommendations. Please try again.",
              });
          }
        }
      } catch (error) {
        if (!controller.signal.aborted)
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
  }, [attempt]);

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

  return (
    <RecommendationDashboard
      recommendations={recommendations}
      preferences={state.kind === "loaded" ? state.preferences : samplePreferences}
      requestNotice={
        state.kind === "loaded"
          ? {
              message:
                requestState.kind === "resolved"
                  ? requestMessages[requestState.request.kind]
                  : requestState.kind === "error"
                    ? requestState.message
                    : requestMessages.checking,
              onRetry: requestState.kind === "error" ? retry : undefined,
            }
          : undefined
      }
      profileNotice={
        state.kind === "loaded"
          ? undefined
          : {
              message:
                state.kind === "missing"
                  ? "No saved trip profile was found for this browser. Save your Trip preferences to use your destinations and starred interests here."
                  : state.message,
              onRetry: state.kind === "error" ? retry : undefined,
            }
      }
    />
  );
}
