"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { discoveryStateSchema, type DiscoveryState } from "@/modules/recommendations/discovery";
import { generatedPlaces, savedRecommendationPreferences } from "@/lib/recommendations/live";
import { RecommendationDashboard } from "./RecommendationDashboard";
import styles from "./recommendations.module.css";

export function RecommendationExperience() {
  const [state, setState] = useState<DiscoveryState | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let polls = 0;
    let requestedRetry = retry > 0;
    async function request(generate = false, explicitRetry = false) {
      const response = await fetch("/api/recommendations", {
        method: generate ? "POST" : "GET",
        cache: "no-store",
        signal: controller.signal,
        ...(generate
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ retry: explicitRetry }),
            }
          : {}),
      });
      return discoveryStateSchema.parse(await response.json());
    }
    async function load() {
      try {
        let next = await request();
        if (next.status === "missing" || (requestedRetry && next.status === "failed")) {
          const explicitRetry = requestedRetry;
          requestedRetry = false;
          if (!controller.signal.aborted) setState({ status: "pending" });
          next = await request(true, explicitRetry);
        }
        if (controller.signal.aborted) return;
        setState(next);
        if (next.status === "pending" || next.status === "missing") {
          if (++polls >= 65)
            setState({
              status: "failed",
              message:
                "This is taking longer than expected. Your profile is saved. Please try again.",
            });
          else timer = setTimeout(() => void load(), 2000);
        }
      } catch {
        if (!controller.signal.aborted)
          setState({
            status: "unavailable",
            message:
              "We couldn’t load your recommendations. Your profile is safe. Please try again.",
          });
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [retry]);

  if (state?.status === "ready")
    return (
      <RecommendationDashboard
        key={state.generationId}
        recommendations={generatedPlaces(state.response, state.generationId)}
        preferences={savedRecommendationPreferences(state.input)}
      />
    );
  const loading = !state || state.status === "pending" || state.status === "missing";
  const needsProfile = state?.status === "missing-profile" || state?.status === "unauthenticated";
  return (
    <main className={styles.loading} aria-busy={loading}>
      <div>
        <h1>
          {loading
            ? "Finding places for your trip…"
            : needsProfile
              ? "Start with your travel profile"
              : state?.status === "unavailable"
                ? "We couldn’t open your discoveries"
                : "Your profile is saved"}
        </h1>
        <p role={loading ? "status" : needsProfile ? undefined : "alert"}>
          {loading
            ? "We’re preparing personalised recommendations from your saved preferences. This may take about a minute."
            : needsProfile
              ? "Save your destinations and travel preferences to discover places chosen for you."
              : state && "message" in state
                ? state.message
                : "Please try again."}
        </p>
        {!loading && !needsProfile && (
          <button
            className="button-primary"
            type="button"
            onClick={() => {
              setState(null);
              setRetry((value) => value + 1);
            }}
          >
            Try again
          </button>
        )}
        <p>
          <Link href="/">Trip preferences</Link>
        </p>
      </div>
    </main>
  );
}
