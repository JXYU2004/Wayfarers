"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { defaultProfile, steps } from "../travel-options";
import { profileSchema, savedProfileSchema, stepSchemas, validationErrors } from "../contract";
import type { FieldErrors, SavedProfile, TravelProfile } from "../contract";
import { BrandMark, Icon } from "@/components/ui/Icon";
import { JourneyNavigation } from "@/components/navigation/JourneyNavigation";
import { ProgressIndicator } from "./ProgressIndicator";
import { TripDetails } from "./TripDetails";
import { TravelInterests } from "./TravelInterests";
import { TravelStyle } from "./TravelStyle";
import { PracticalPreferences } from "./PracticalPreferences";
import { ProfileSummary } from "./ProfileSummary";
import {
  ensureAnonymousSession,
  inspectAnonymousSession,
  getVerifiedOwnerId,
  type BrowserIdentityState,
} from "@/lib/supabase/client";
import { BrowserSessionLostError } from "@/lib/supabase/errors";
import { tripPreferencesHref } from "@/lib/navigation";
import { recommendationSummarySchema } from "@/modules/recommendations/read-contract";
import { useRecommendationSession } from "@/components/recommendations/RecommendationRequestProvider";
import { useTripSaveNotice } from "@/components/TripSaveNotice";

import {
  baselineChanged,
  discardDraft,
  draftContext,
  draftEntry,
  draftStep,
  matchingDraft,
  prepareDraft,
  profileReference,
  readDrafts,
  storeDraft,
  type Draft,
  type StoredDraft,
} from "../drafts";

const headings = [
  "Trip details",
  "Travel interests",
  "Travel style",
  "Practical preferences",
  "Review your trip",
];
interface SurveyState {
  profile: TravelProfile;
  step: number;
  furthestStep: number;
  ready: boolean;
}

async function fetchSavedProfile(
  ownerId: string,
  signal: AbortSignal,
): Promise<SavedProfile | null> {
  const response = await fetch("/api/trips", { cache: "no-store", signal });
  const data = await response.json();
  if (data.code === "AUTH_REQUIRED") throw new BrowserSessionLostError();
  if (!response.ok) throw new Error("We couldn’t load your saved profile. Please try again.");
  const confirmed = z.object({ profile: savedProfileSchema.nullable() }).safeParse(data);
  if (!confirmed.success)
    throw new Error("We couldn’t confirm your saved profile. Please try again.");
  const loaded = confirmed.data.profile;
  if (loaded && loaded.id !== ownerId)
    throw new Error("Your browser identity changed. Please retry opening your profile.");
  return loaded;
}

async function hasCompletedRecommendations(signal: AbortSignal): Promise<boolean> {
  const response = await fetch("/api/recommendations/latest", { cache: "no-store", signal });
  const data: unknown = await response.json().catch(() => null);
  const failure = z.object({ code: z.string() }).safeParse(data);
  if (failure.success && failure.data.code === "AUTH_REQUIRED") throw new BrowserSessionLostError();
  if (!response.ok)
    throw new Error("We couldn’t check your saved recommendations. Please try again.");
  const result = z
    .object({ recommendation: recommendationSummarySchema.nullable() })
    .safeParse(data);
  if (!result.success)
    throw new Error("We couldn’t confirm your saved recommendations. Please try again.");
  return result.data.recommendation !== null;
}

export function Onboarding({
  databaseConfigured,
  explicitEdit,
}: {
  databaseConfigured: boolean;
  explicitEdit: boolean;
}) {
  const router = useRouter();
  const notifySavedTrip = useTripSaveNotice();
  const recommendationSession = useRecommendationSession();
  const [survey, setSurvey] = useState<SurveyState>({
    profile: defaultProfile,
    step: 0,
    furthestStep: 0,
    ready: false,
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [editing, setEditing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [sessionLost, setSessionLost] = useState(false);
  const [saved, setSaved] = useState<SavedProfile | null>(null);
  const [dirty, setDirty] = useState(false);
  const [draftStatus, setDraftStatus] = useState("Preparing your draft…");
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [draftNotice, setDraftNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [loadStatus, setLoadStatus] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [recovery, setRecovery] = useState<{
    entry: StoredDraft;
    saved: SavedProfile | null;
    stale: boolean;
  } | null>(null);
  const choiceHeadingRef = useRef<HTMLHeadingElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const aboutRef = useRef<HTMLDialogElement>(null);
  const requestInFlight = useRef(false);
  const drafts = useRef(draftContext());
  const initialIdentity = useRef<BrowserIdentityState | null>(null);
  const { profile, step, furthestStep } = survey;

  const persist = useCallback((draft: Draft) => {
    try {
      drafts.current.stored = storeDraft(draft, drafts.current.stored);
      setStorageAvailable(true);
      setDraftStatus("Draft saved on this device");
    } catch {
      setStorageAvailable(false);
      setDraftStatus("Draft available for this visit");
    }
  }, []);

  const applySaved = useCallback((loaded: SavedProfile | null) => {
    drafts.current.active = null;
    drafts.current.stored = null;
    drafts.current.baseline = profileReference(loaded);
    setSaved(loaded);
    setSurvey({
      profile: loaded?.answers ?? structuredClone(defaultProfile),
      step: loaded ? 4 : 0,
      furthestStep: loaded ? 4 : 0,
      ready: true,
    });
    setDirty(false);
    setDraftStatus(
      loaded
        ? "Saved to your profile"
        : "No saved profile yet. Your answers will be saved on this device as you fill them in.",
    );
    setLoadStatus(loaded ? "Your saved profile has been restored." : "");
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function openProfile() {
      await Promise.resolve();
      if (controller.signal.aborted) return;
      setSurvey((current) => ({ ...current, ready: false }));
      initialIdentity.current = null;
      drafts.current.snapshotLoaded = false;
      setLoadError("");
      setLoadStatus("Opening your travel profile…");
      setSessionLost(false);
      let awaitingChoice = false;
      let entryDecisionResolved = explicitEdit || !databaseConfigured;
      try {
        let identity = databaseConfigured ? await inspectAnonymousSession() : "absent";
        if (controller.signal.aborted) return;
        let ownerId: string | null = null;
        if (identity === "available") {
          try {
            ownerId = await getVerifiedOwnerId();
            if (controller.signal.aborted) return;
            if (!explicitEdit) {
              const completed = await hasCompletedRecommendations(
                AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
              );
              if (controller.signal.aborted) return;
              if (completed) {
                setLoadStatus("Opening your recommendations…");
                router.replace("/recommendations");
                return;
              }
            }
          } catch (error) {
            if (!(error instanceof BrowserSessionLostError)) throw error;
            identity = "lost";
            ownerId = null;
          }
        }
        if (controller.signal.aborted) return;
        entryDecisionResolved = true;
        initialIdentity.current = identity;
        if (databaseConfigured && identity !== "available")
          recommendationSession.verifyIdentity(null);
        setSessionLost(identity === "lost");
        const context = drafts.current;
        if (context.active?.ownerId && ownerId && context.active.ownerId !== ownerId) {
          persist(context.active);
          if (!context.stored || context.stored.draft.revision !== context.active.revision)
            throw new Error(
              "Keep this tab open: your previous identity’s edits could not be stored.",
            );
          context.active = null;
          context.stored = null;
          context.baseline = null;
          setSaved(null);
          setDirty(false);
          setSurvey({
            profile: structuredClone(defaultProfile),
            step: 0,
            furthestStep: 0,
            ready: false,
          });
        }
        let entries: StoredDraft[] = [];
        try {
          const result = readDrafts();
          entries = result.entries;
          setStorageAvailable(true);
          setDraftNotice(
            result.corrupt
              ? "An unreadable draft was kept on this device. You can use the saved profile or continue with new answers."
              : "",
          );
        } catch {
          setStorageAvailable(false);
        }
        const entry = context.active
          ? context.stored?.draft.revision === context.active.revision
            ? context.stored
            : draftEntry(context.active)
          : matchingDraft(entries, ownerId, identity === "lost");
        if (!entry && entries.some(({ draft }) => draft.ownerId && draft.ownerId !== ownerId))
          setDraftNotice(
            "Unfinished answers from another identity are kept on this device and will not be used for this profile.",
          );
        context.ownerId = identity === "lost" && entry ? entry.draft.ownerId : ownerId;
        if (entry) {
          context.active = entry.draft;
          context.stored ??= entry;
          context.baseline = entry.draft.baseline;
          // Owned drafts are applied only after identity verification. Unknown
          // legacy/pre-auth drafts need confirmation before attaching to an owner.
          if (
            entry.draft.origin !== "legacy" &&
            (entry.draft.ownerId === ownerId || identity === "lost")
          ) {
            setSurvey({
              profile: entry.draft.profile,
              step: draftStep(entry.draft.profile, entry.draft.step),
              furthestStep: entry.draft.furthestStep,
              ready: false,
            });
            setDirty(true);
          }
        }
        let loaded: SavedProfile | null = null;
        if (identity === "available") {
          loaded = await fetchSavedProfile(
            ownerId!,
            AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
          );
        }
        if (controller.signal.aborted) return;
        context.snapshotLoaded = identity !== "lost";
        if (
          entry &&
          (entry.draft.origin === "legacy" ||
            (identity !== "lost" &&
              (loaded || entry.draft.ownerId !== ownerId || baselineChanged(entry.draft, loaded))))
        ) {
          awaitingChoice = true;
          setRecovery({ entry, saved: loaded, stale: baselineChanged(entry.draft, loaded) });
          setDraftStatus("Choose which answers to use before continuing.");
          setLoadStatus("");
        } else if (entry) {
          setLoadStatus("");
        } else {
          applySaved(loaded);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setLoadStatus("");
        if (error instanceof BrowserSessionLostError) {
          initialIdentity.current = "lost";
          setSessionLost(true);
        } else
          setLoadError(
            error instanceof Error && error.name !== "TypeError" && error.name !== "TimeoutError"
              ? error.message
              : "We couldn’t open your profile. Your answers are still here. Please try again.",
          );
      } finally {
        if (!controller.signal.aborted)
          setSurvey((current) => ({
            ...current,
            ready:
              entryDecisionResolved &&
              (drafts.current.active?.origin !== "legacy" || awaitingChoice),
          }));
      }
    }
    void openProfile();
    return () => controller.abort();
  }, [
    databaseConfigured,
    explicitEdit,
    loadAttempt,
    applySaved,
    persist,
    router,
    recommendationSession,
  ]);

  useEffect(() => {
    if (recovery) choiceHeadingRef.current?.focus();
  }, [recovery]);

  useEffect(() => {
    if (!survey.ready || !dirty || recovery) return;
    const draft = prepareDraft(drafts.current, survey.profile, survey.step, survey.furthestStep);
    drafts.current.active = draft;
    const timer = window.setTimeout(() => {
      if (drafts.current.active?.revision === draft.revision) persist(draft);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [survey, dirty, recovery, persist]);

  function chooseAnswers(source: "draft" | "saved") {
    if (!recovery || requestInFlight.current) return;
    const context = drafts.current;
    if (source === "saved") {
      try {
        discardDraft(recovery.entry);
        if (context.stored && context.stored.key !== recovery.entry.key)
          discardDraft(context.stored);
      } catch {
        setStorageAvailable(false);
      }
      applySaved(recovery.saved);
    } else {
      context.baseline = profileReference(recovery.saved);
      const draft = prepareDraft(
        context,
        recovery.entry.draft.profile,
        draftStep(recovery.entry.draft.profile, recovery.entry.draft.step),
        recovery.entry.draft.furthestStep,
      );
      context.active = draft;
      persist(draft);
      setSaved(recovery.saved);
      setSurvey({
        profile: draft.profile,
        step: draft.step,
        furthestStep: draft.furthestStep,
        ready: true,
      });
      setDirty(true);
      setLoadStatus("Your unfinished answers have been resumed. Save when you’re ready.");
    }
    setErrors({});
    setEditing(false);
    setSubmitError("");
    setLoadError("");
    setRecovery(null);
    requestAnimationFrame(() => headingRef.current?.focus());
  }

  function update<K extends keyof TravelProfile>(key: K, value: TravelProfile[K]) {
    setSurvey((current) => ({ ...current, profile: { ...current.profile, [key]: value } }));
    setDirty(true);
    if (drafts.current.snapshotLoaded) setLoadError("");
    setLoadStatus("");
    setErrors((current) => ({ ...current, [key]: undefined }));
    setSubmitError("");
    setDraftStatus("Saving your draft…");
  }

  function navigate(target: number) {
    if (requestInFlight.current || !survey.ready || recovery) return;
    setSurvey((current) => ({
      ...current,
      step: target,
      furthestStep: Math.max(current.furthestStep, target),
    }));
    setErrors({});
    setSubmitError("");
    requestAnimationFrame(() => {
      headingRef.current?.focus({ preventScroll: true });
      document.getElementById("journey-start")?.scrollIntoView({ block: "start" });
    });
  }

  function validateStep() {
    const result = stepSchemas[step].safeParse(profile);
    if (!result.success) {
      setErrors(validationErrors(result.error));
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>("[aria-invalid='true'], .field-error")?.focus(),
      );
      return false;
    }
    return true;
  }

  async function submitProfile(startFresh = false) {
    if (requestInFlight.current || !survey.ready || recovery) return;
    const result = profileSchema.safeParse(profile);
    if (!result.success) {
      navigate(
        Math.max(
          0,
          stepSchemas.findIndex((schema) => !schema.safeParse(profile).success),
        ),
      );
      setErrors(validationErrors(result.error));
      return;
    }
    requestInFlight.current = true;
    setSubmitting(true);
    setLoadStatus("");
    setSubmitError("");
    const context = drafts.current;
    context.active = prepareDraft(context, profile, step, furthestStep);
    persist(context.active);
    let savedIdentity: ReturnType<typeof recommendationSession.captureIdentity> = null;
    try {
      if (databaseConfigured) {
        const establishing = startFresh || initialIdentity.current === "absent";
        if (establishing) await ensureAnonymousSession(startFresh);
        else if (initialIdentity.current === "lost") throw new BrowserSessionLostError();
        else if (!context.snapshotLoaded || initialIdentity.current === null)
          throw new Error(
            "Please retry opening your profile before saving. Your draft is still here.",
          );
        const identityVersion = recommendationSession.identityVersion();
        const ownerId = await getVerifiedOwnerId();
        savedIdentity = recommendationSession.captureIdentity(ownerId, identityVersion);
        if (context.ownerId && context.ownerId !== ownerId && !startFresh)
          throw new Error(
            "Your browser identity changed. Retry opening your profile; your previous edits are kept on this device.",
          );
        initialIdentity.current = "available";
        if (establishing) {
          context.ownerId = ownerId;
          context.baseline = null;
          context.active = prepareDraft(context, profile, step, furthestStep);
          persist(context.active);
          context.snapshotLoaded = false;
          const snapshot = await fetchSavedProfile(ownerId, AbortSignal.timeout(20_000));
          context.snapshotLoaded = true;
          if (snapshot) {
            setRecovery({ entry: draftEntry(context.active), saved: snapshot, stale: false });
            return;
          }
          context.baseline = profileReference(snapshot);
          if (startFresh) setSaved(null);
        }
        context.ownerId = ownerId;
        context.active = prepareDraft(context, profile, step, furthestStep);
        persist(context.active);
      }
      const submitted = context.active;
      const previous = context.stored;
      const response = await fetch("/api/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profile: result.data }),
        signal: AbortSignal.timeout(20_000),
      });
      const data = await response.json();
      if (data.code === "AUTH_REQUIRED") throw new BrowserSessionLostError();
      if (!response.ok)
        throw new Error(data.message || "We couldn’t save your profile. Please try again.");
      const parsed = savedProfileSchema.safeParse(data.profile);
      if (!parsed.success)
        throw new Error("We couldn’t confirm that your profile was saved. Please try again.");
      const confirmed = parsed.data;
      if (databaseConfigured && confirmed.id !== context.ownerId)
        throw new Error("We couldn’t confirm the saved profile owner. Your draft is still here.");
      context.ownerId = confirmed.id;
      try {
        discardDraft(draftEntry(submitted));
        if (previous && previous.draft.draftId === submitted.draftId) discardDraft(previous);
      } catch {
        setStorageAvailable(false);
      }
      setSaved(confirmed);
      notifySavedTrip(confirmed.answers.tripName);
      setSessionLost(false);
      setLoadError("");
      if (context.active?.revision === submitted.revision) {
        context.active = null;
        context.stored = null;
        context.baseline = profileReference(confirmed);
        setSurvey((current) => ({ ...current, profile: confirmed.answers, furthestStep: 4 }));
        setDirty(false);
        setDraftStatus("Saved to your profile");
      }
      // A successful save remains successful even if identity changed or storage failed.
      if (!databaseConfigured) savedIdentity = recommendationSession.captureIdentity(confirmed.id);
      recommendationSession.saved(confirmed.id, savedIdentity);
      router.push("/recommendations");
    } catch (error) {
      const lost = error instanceof BrowserSessionLostError;
      if (lost) initialIdentity.current = "lost";
      setSessionLost(lost);
      const message =
        error instanceof Error && error.name !== "TimeoutError" && error.name !== "TypeError"
          ? error.message
          : "We couldn’t reach the server. Your draft is still here. Check your connection and try again.";
      if (!lost && !context.snapshotLoaded && initialIdentity.current === "available") {
        setLoadError(message);
        setSubmitError("");
      } else setSubmitError(message);
      requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      requestInFlight.current = false;
      setSubmitting(false);
    }
  }

  function handleNext(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === 4) {
      void submitProfile();
      return;
    }
    if (validateStep()) {
      navigate(editing ? 4 : step + 1);
      if (editing) setEditing(false);
    }
  }

  function resetAnswers() {
    if (requestInFlight.current || recovery) return;
    setSurvey((current) => ({
      ...current,
      profile: structuredClone(defaultProfile),
      step: 0,
      furthestStep: 0,
    }));
    setDirty(true);
    setLoadStatus("");
    setDraftStatus("Saving your draft…");
    setErrors({});
    setEditing(false);
    setSubmitError("");
    setSessionLost(false);
    requestAnimationFrame(() => headingRef.current?.focus());
  }

  return (
    <div className="site-shell">
      <div className="scenic-background" aria-hidden="true" />
      <a className="skip-link" href="#journey-start">
        Skip to your travel profile
      </a>
      <div className="app-panel">
        <header className="site-header">
          <Link href={tripPreferencesHref} className="brand" aria-label="Wayfarers home">
            <BrandMark />
            <span>WAYFARERS</span>
          </Link>
          <nav className="header-actions" aria-label="Main navigation">
            <Link href="/recommendations" className="discovery-link">
              <Icon name="compass" size={15} />
              Explore places
            </Link>
            <button
              className="about-button"
              type="button"
              onClick={() => aboutRef.current?.showModal()}
            >
              <span>How it works</span>
            </button>
          </nav>
          <div className="survey-journey-navigation">
            <JourneyNavigation current="preferences" />
          </div>
        </header>
        <main className="page-container">
          <div className="page-intro">
            <h1>Plan your trip</h1>
          </div>
          {loadStatus && <p role="status">{loadStatus}</p>}
          {draftNotice && <p role="status">{draftNotice}</p>}
          {sessionLost && !submitError && (
            <div className="submission-error" role="status">
              <p>
                Your previous browser session is no longer available. Your draft is still here.
                Retry opening your profile, or review your answers to choose session recovery.
              </p>
              <button
                type="button"
                className="button-back"
                onClick={() => setLoadAttempt((attempt) => attempt + 1)}
              >
                Retry opening profile
              </button>
            </div>
          )}
          {loadError && (
            <div className="submission-error" role="alert">
              <p>{loadError}</p>
              <button
                type="button"
                className="button-back"
                onClick={() => setLoadAttempt((attempt) => attempt + 1)}
              >
                Retry opening profile
              </button>
            </div>
          )}
          {recovery && (
            <section className="draft-choice" aria-labelledby="draft-choice-heading">
              <h2 id="draft-choice-heading" ref={choiceHeadingRef} tabIndex={-1}>
                Choose which answers to use
              </h2>
              <p>
                {recovery.entry.draft.origin === "legacy"
                  ? "This older draft has no verified owner or saved-version information. Resume only if these are your answers."
                  : "You have unfinished answers on this device. Resume them, or use the saved version instead."}
                {recovery.stale &&
                  " The saved version changed since this draft began. Resuming and saving these older answers will replace that saved version."}
              </p>
              <div className="draft-choice-actions">
                <button
                  type="button"
                  className="button-primary"
                  onClick={() => chooseAnswers("draft")}
                >
                  Resume unfinished answers
                </button>
                <button
                  type="button"
                  className="button-back"
                  onClick={() => chooseAnswers("saved")}
                >
                  {recovery.saved ? "Load saved version" : "Start with default answers"}
                </button>
              </div>
            </section>
          )}
          {saved && (
            <section className="success-card">
              <Icon name="check" size={24} />
              <h2>{dirty ? "Unsaved changes" : "Your travel profile is ready."}</h2>
              <p>
                {dirty
                  ? "Save again to replace your saved answers with these changes."
                  : "Your answers are saved. You can keep editing below and save again."}
              </p>
              <div className="saved-reference">
                <div>
                  <span>Profile reference: {saved.id}</span>
                </div>
              </div>
              <p className="success-footnote">
                This is your travel profile. No itinerary or recommendations have been generated.
              </p>
              <p className="success-footnote">
                Your profile is saved in this browser. Clearing site data may delete your saved
                profile.
              </p>
              <p className="success-footnote">
                Resetting clears this form. Your saved answers change only when you save again.
              </p>
              <button
                type="button"
                className="button-back"
                disabled={submitting}
                onClick={resetAnswers}
              >
                Reset answers
              </button>
            </section>
          )}
          <>
            <div className="progress-line">
              <ProgressIndicator
                current={step}
                furthestStep={furthestStep}
                onNavigate={(target) => navigate(target)}
              />
            </div>
            <div className="form-workspace" id="journey-start">
              <section className="profile-form" aria-labelledby="step-heading">
                <div className="form-heading">
                  <h2 id="step-heading" ref={headingRef} tabIndex={-1}>
                    {headings[step]}
                  </h2>
                  <span className="step-count">
                    {step === 4 ? "4 steps complete" : `Step ${step + 1} of ${steps.length}`}
                  </span>
                </div>
                <form noValidate onSubmit={handleNext} aria-busy={submitting || !survey.ready}>
                  <fieldset
                    className="form-content-fieldset"
                    disabled={submitting || !survey.ready || recovery !== null}
                  >
                    <div key={step} className="step-transition">
                      {step === 0 && (
                        <TripDetails profile={profile} update={update} errors={errors} />
                      )}
                      {step === 1 && (
                        <TravelInterests profile={profile} update={update} errors={errors} />
                      )}
                      {step === 2 && (
                        <TravelStyle profile={profile} update={update} errors={errors} />
                      )}
                      {step === 3 && (
                        <PracticalPreferences profile={profile} update={update} errors={errors} />
                      )}
                      {step === 4 && (
                        <ProfileSummary
                          profile={profile}
                          onEdit={(target) => {
                            setEditing(true);
                            navigate(target);
                          }}
                        />
                      )}
                    </div>
                    {!databaseConfigured && step === 4 && (
                      <div className="development-note">
                        <Icon name="info" size={16} />
                        <p>
                          Database saving is unavailable in this preview. You can keep editing your
                          draft.
                        </p>
                      </div>
                    )}
                    {submitError && (
                      <div className="submission-error" ref={errorRef} tabIndex={-1} role="alert">
                        <Icon name="info" size={18} />
                        <p>{submitError}</p>
                        {sessionLost && (
                          <button
                            className="button-back"
                            type="button"
                            onClick={() => void submitProfile(true)}
                          >
                            Start a new session and save this draft
                          </button>
                        )}
                      </div>
                    )}
                    <div className="form-actions">
                      <div>
                        {step > 0 ? (
                          <button
                            className="button-back"
                            type="button"
                            onClick={() => navigate(step - 1)}
                          >
                            <Icon name="arrowLeft" size={16} />
                            Back
                          </button>
                        ) : (
                          <span className="required-note">
                            <span className="required">*</span> Required fields
                          </span>
                        )}
                      </div>
                      <button className="button-primary" type="submit">
                        {submitting ? (
                          <>
                            <Icon name="loader" size={17} className="spin" />
                            Saving profile…
                          </>
                        ) : (
                          <>
                            {step === 4
                              ? "Save travel profile"
                              : editing
                                ? "Save & return to review"
                                : step === 3
                                  ? "Review my profile"
                                  : "Continue"}
                            <Icon name={step === 4 ? "check" : "arrowRight"} size={17} />
                          </>
                        )}
                      </button>
                    </div>
                  </fieldset>
                </form>
                <div className="draft-status" aria-live="polite">
                  <Icon name={storageAvailable ? "check" : "info"} size={13} />
                  {submitting
                    ? "Saving profile…"
                    : storageAvailable
                      ? !dirty && saved
                        ? "Saved to your profile"
                        : draftStatus
                      : "Browser storage is unavailable. Keep this tab open to retain your draft."}
                </div>
              </section>
            </div>
          </>
        </main>
      </div>
      <dialog ref={aboutRef} className="about-dialog">
        <button
          type="button"
          className="dialog-close"
          aria-label="Close explanation"
          onClick={() => aboutRef.current?.close()}
        >
          <Icon name="x" />
        </button>
        <h2>How it works</h2>
        <p>
          Tell us about your trip, your interests, your travel style and the practical details.
          Review your answers, then save your travel profile.
        </p>
        <p>
          Your draft is saved on this device when browser storage is available. No account is
          needed. Saving creates an anonymous identity remembered by this browser’s session. Your
          profile is saved in this browser. Clearing site data may delete your saved profile.
        </p>
        <p>This stage only collects your preferences. It does not generate an itinerary.</p>
        <button className="button-primary" type="button" onClick={() => aboutRef.current?.close()}>
          Got it
        </button>
      </dialog>
    </div>
  );
}
