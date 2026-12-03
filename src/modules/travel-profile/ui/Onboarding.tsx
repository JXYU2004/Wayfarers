"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { z } from "zod";
import { defaultProfile, steps } from "../travel-options";
import {
  persistedDraftSchema,
  profileSchema,
  savedProfileSchema,
  stepSchemas,
  validationErrors,
} from "../contract";
import type { FieldErrors, SavedProfile, TravelProfile } from "../contract";
import { BrandMark, Icon } from "@/components/ui/Icon";
import { ProgressIndicator } from "./ProgressIndicator";
import { TripDetails } from "./TripDetails";
import { TravelInterests } from "./TravelInterests";
import { TravelStyle } from "./TravelStyle";
import { PracticalPreferences } from "./PracticalPreferences";
import { ProfileSummary } from "./ProfileSummary";
import { ensureAnonymousSession } from "@/lib/supabase/client";
import { BrowserSessionLostError } from "@/lib/supabase/errors";

const DRAFT_KEY = "wayfarers:travel-profile:v1";
const SESSION_KEY = "wayfarers:anonymous-session";
const headings = [
  "Trip details",
  "Travel interests",
  "Travel style",
  "Practical preferences",
  "Review your trip",
];
interface SurveyState {
  profile: TravelProfile;
  profileId: string;
  sessionId: string;
  step: number;
  ready: boolean;
}

export function Onboarding({ databaseConfigured }: { databaseConfigured: boolean }) {
  const [survey, setSurvey] = useState<SurveyState>({
    profile: defaultProfile,
    profileId: "",
    sessionId: "",
    step: 0,
    ready: false,
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [editing, setEditing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [sessionLost, setSessionLost] = useState(false);
  const [saved, setSaved] = useState<SavedProfile | null>(null);
  const [dirty, setDirty] = useState(true);
  const [draftStatus, setDraftStatus] = useState("Preparing your draft…");
  const [storageAvailable, setStorageAvailable] = useState(true);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const aboutRef = useRef<HTMLDialogElement>(null);
  const requestInFlight = useRef(false);
  const { profile, step } = survey;

  useEffect(() => {
    let initial: SurveyState = {
      profile: structuredClone(defaultProfile),
      profileId: crypto.randomUUID(),
      sessionId: crypto.randomUUID(),
      step: 0,
      ready: true,
    };
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      const result = raw ? persistedDraftSchema.safeParse(JSON.parse(raw)) : null;
      const existingSession = localStorage.getItem(SESSION_KEY);
      if (result?.success) {
        const restored = result.data;
        // An incomplete/corrupted draft must never jump straight to review.
        const firstInvalid = stepSchemas.findIndex(
          (schema) => !schema.safeParse(restored.profile).success,
        );
        initial = {
          ...restored,
          step: firstInvalid >= 0 ? Math.min(restored.step, firstInvalid) : restored.step,
          ready: true,
        };
      } else if (existingSession && z.uuid().safeParse(existingSession).success)
        initial.sessionId = existingSession;
      localStorage.setItem(SESSION_KEY, initial.sessionId);
    } catch {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Report browser storage availability after hydration.
      setStorageAvailable(false);
    }
    setSurvey(initial);
  }, []);

  useEffect(() => {
    if (!survey.ready || !dirty) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({
            version: 1,
            profile: survey.profile,
            profileId: survey.profileId,
            sessionId: survey.sessionId,
            step: survey.step,
          }),
        );
        setDraftStatus("Draft saved on this device");
        setStorageAvailable(true);
      } catch {
        setDraftStatus("Draft available for this visit");
        setStorageAvailable(false);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [survey, dirty]);

  function update<K extends keyof TravelProfile>(key: K, value: TravelProfile[K]) {
    setSurvey((current) => ({
      ...current,
      profile: { ...current.profile, [key]: value },
    }));
    setDirty(true);
    setErrors((current) => ({ ...current, [key]: undefined }));
    setSubmitError("");
    setDraftStatus("Saving your draft…");
  }

  function navigate(target: number) {
    if (requestInFlight.current) return;
    setSurvey((current) => ({ ...current, step: target }));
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
    if (requestInFlight.current) return;
    const result = profileSchema.safeParse(profile);
    if (!result.success) {
      const invalidStep = stepSchemas.findIndex((schema) => !schema.safeParse(profile).success);
      navigate(Math.max(0, invalidStep));
      setErrors(validationErrors(result.error));
      return;
    }
    requestInFlight.current = true;
    setSubmitting(true);
    setSubmitError("");
    try {
      if (databaseConfigured) await ensureAnonymousSession(startFresh);
      if (startFresh) setSaved(null);
      const response = await fetch("/api/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: result.data,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      const data = await response.json();
      if (data.code === "AUTH_REQUIRED") throw new BrowserSessionLostError();
      if (!response.ok)
        throw new Error(data.message || "We couldn’t save your profile. Please try again.");
      const confirmed = savedProfileSchema.safeParse(data.profile);
      if (!confirmed.success)
        throw new Error("We couldn’t confirm that your profile was saved. Please try again.");
      setSaved(confirmed.data);
      setSurvey((current) => ({
        ...current,
        profile: confirmed.data.answers,
        profileId: confirmed.data.id,
      }));
      setDirty(false);
      setDraftStatus("Saved to your profile");
      setSessionLost(false);
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        /* The saved confirmation remains valid if storage is blocked. */
      }
      requestAnimationFrame(() => headingRef.current?.focus());
    } catch (error) {
      setSessionLost(error instanceof BrowserSessionLostError);
      setSubmitError(
        error instanceof Error && error.name !== "TimeoutError" && error.name !== "TypeError"
          ? error.message
          : "We couldn’t reach the server. Your draft is still here. Check your connection and try again.",
      );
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
    if (requestInFlight.current) return;
    setSurvey((current) => ({
      ...current,
      profile: structuredClone(defaultProfile),
      step: 0,
    }));
    setDirty(true);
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
          <Link href="/" className="brand" aria-label="Wayfarers home">
            <BrandMark />
            <span>WAYFARERS</span>
          </Link>
          <button
            className="about-button"
            type="button"
            onClick={() => aboutRef.current?.showModal()}
          >
            <span>How it works</span>
          </button>
        </header>
        <main className="page-container">
          <div className="page-intro">
            <h1>Plan your trip</h1>
          </div>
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
                Keep this browser’s session to access your saved profile. Clearing site data or
                losing the session removes access. Your profile does not automatically appear on
                another device.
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
              <ProgressIndicator current={step} onNavigate={(target) => navigate(target)} />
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
                <form noValidate onSubmit={handleNext} aria-busy={submitting}>
                  <fieldset
                    className="form-content-fieldset"
                    disabled={submitting || !survey.ready}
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
          needed. Saving creates an anonymous identity remembered by this browser’s session.
          Clearing site data or losing that session removes access to saved profiles.
        </p>
        <p>This stage only collects your preferences. It does not generate an itinerary.</p>
        <button className="button-primary" type="button" onClick={() => aboutRef.current?.close()}>
          Got it
        </button>
      </dialog>
    </div>
  );
}
