"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { savedProfileSchema } from "@/modules/travel-profile/contract";
import { preferencesFromSavedProfile, samplePreferences } from "@/lib/recommendations/preferences";
import type { PlaceRecommendation, RecommendationPreferences } from "@/types/recommendations";
import { RecommendationDashboard } from "./RecommendationDashboard";
import { GenerationControls } from "./GenerationControls";
import { generatedPlaces } from "@/lib/recommendations/generated-places";
import styles from "./recommendations.module.css";

const profileResponseSchema = z.object({ profile: savedProfileSchema.nullable() });
const errorResponseSchema = z.object({ code: z.string() });
const retrievalFailure = "We couldn’t load your saved profile. Please try again.";

type ProfileState =
  | { kind: "loading" }
  | { kind: "loaded"; preferences: RecommendationPreferences }
  | { kind: "missing" }
  | { kind: "error"; message: string };

export function RecommendationExperience({
  recommendations,
}: {
  recommendations: PlaceRecommendation[];
}) {
  const [state, setState] = useState<ProfileState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [generated, setGenerated] = useState<PlaceRecommendation[] | null>(null);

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
      recommendations={generated ?? recommendations}
      isGenerated={generated !== null}
      generationControls={
        state.kind === "loaded" ? (
          <GenerationControls onGenerated={(result) => setGenerated(generatedPlaces(result))} />
        ) : undefined
      }
      preferences={state.kind === "loaded" ? state.preferences : samplePreferences}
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
