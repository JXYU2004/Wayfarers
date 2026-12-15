"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { savedProfileSchema } from "@/modules/travel-profile/contract";
import {
  completedRecommendationSchema,
  type CompletedRecommendation,
} from "@/modules/recommendations/read-contract";
import { ownedRecommendationStatusSchema } from "@/modules/recommendations/resolution-contract";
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

const profileSchema = z.object({ profile: savedProfileSchema.nullable() });
const contentSchema = z.object({ recommendation: completedRecommendationSchema.nullable() });
const errorSchema = z.object({ code: z.string() });
const lostMessage =
  "Your browser session could not be verified. Return to Trip preferences to check your session, or try again.";
const changedMessage =
  "Your browser identity changed. Retry to open your current profile, or return to Trip preferences.";
class SessionLost extends Error {}

type ProfileState =
  | { kind: "loading" }
  | { kind: "loaded"; ownerId: string; preferences: RecommendationPreferences }
  | { kind: "missing" }
  | { kind: "error"; message: string };
type DisplayState =
  | { kind: "loading" }
  | { kind: "loaded"; ownerId: string; result: CompletedRecommendation | null }
  | { kind: "error"; message: string };
type ReadMode = "all" | "profile" | "status";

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

async function read(path: string, signal: AbortSignal) {
  const response = await fetch(path, { cache: "no-store", signal });
  const data: unknown = await response.json().catch(() => null);
  signal.throwIfAborted();
  if (response.status === 401) throw new SessionLost(lostMessage);
  return { response, data };
}
async function readProfile(signal: AbortSignal) {
  const { response, data } = await read("/api/trips", signal);
  if (!response.ok) {
    const error = errorSchema.safeParse(data);
    throw new Error(
      error.success && error.data.code === "DATABASE_NOT_CONFIGURED"
        ? "Saved profiles are unavailable because the database is not configured."
        : error.success && error.data.code === "AUTH_UNAVAILABLE"
          ? "We couldn’t verify your browser session right now. Please try again."
          : "We couldn’t load your saved profile. Please try again.",
    );
  }
  const parsed = profileSchema.safeParse(data);
  if (!parsed.success) throw new Error("We couldn’t confirm your saved profile. Please try again.");
  return parsed.data.profile;
}
async function readStatus(signal: AbortSignal) {
  const { response, data } = await read("/api/recommendations/resolve", signal);
  if (!response.ok)
    throw new Error("We couldn’t check your saved recommendations. Please try again.");
  const parsed = ownedRecommendationStatusSchema.safeParse(data);
  if (!parsed.success)
    throw new Error("We couldn’t confirm your saved recommendations. Please try again.");
  return parsed.data;
}
async function readContent(signal: AbortSignal) {
  const { response, data } = await read("/api/recommendations/latest/content", signal);
  if (!response.ok)
    throw new Error("We couldn’t load your saved recommendations. Please try again.");
  const parsed = contentSchema.safeParse(data);
  if (!parsed.success)
    throw new Error("We couldn’t confirm your saved recommendation collection. Please try again.");
  return parsed.data.recommendation;
}
function message(error: unknown, fallback: string) {
  return error instanceof Error && !["TypeError", "TimeoutError"].includes(error.name)
    ? error.message
    : fallback;
}

export function RecommendationExperience() {
  const [profile, setProfile] = useState<ProfileState>({ kind: "loading" });
  const [display, setDisplay] = useState<DisplayState>({ kind: "loading" });
  const [requestError, setRequestError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState({ revision: 0, mode: "all" as ReadMode });
  const lastRefresh = useRef<number | undefined>(undefined);
  const session = useRecommendationSession();
  const snapshot = useRecommendationSnapshot();

  useEffect(() => {
    const controller = new AbortController();
    const mode = lastRefresh.current !== snapshot.refresh ? "all" : attempt.mode;
    lastRefresh.current = snapshot.refresh;
    const inspection = session.start();
    const signal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    async function load() {
      await Promise.resolve();
      if (controller.signal.aborted) return;
      if (mode === "all") {
        setDisplay({ kind: "loading" });
        setProfile({ kind: "loading" });
      }
      setRequestError(null);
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
        }
      } catch (error) {
        if (controller.signal.aborted || !session.current(owned)) return;
        if (error instanceof SessionLost) {
          session.verifyIdentity(null);
          setProfile({ kind: "error", message: lostMessage });
          setDisplay({ kind: "error", message: lostMessage });
          return;
        }
        session.failed(owned);
        const text = message(
          error,
          "We couldn’t check your saved recommendations. Please try again.",
        );
        setRequestError(text);
        if (mode === "all") setDisplay({ kind: "error", message: text });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, session, snapshot.refresh]);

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
          : display.kind === "error"
            ? { message: display.message, onRetry: () => retry("all") }
            : !ownedDisplay
              ? { message: changedMessage, onRetry: () => retry("all") }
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
                requestError ??
                requestMessages[snapshot.request?.kind ?? "checking"] +
                  (collection && pending
                    ? " The collection shown does not include your latest saved changes."
                    : ""),
              onRetry: requestError ? () => retry(ownedDisplay ? "status" : "all") : undefined,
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
