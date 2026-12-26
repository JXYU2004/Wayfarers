import type { OwnedRecommendationStatus } from "@/modules/recommendations/resolution-contract";
import type { RecommendationGenerationHttpResponse } from "@/modules/recommendations/generation-http-contract";
import {
  IdentityChanged,
  SessionLost,
  changedMessage,
  readStatus,
  requestGeneration,
  requestCancellation,
} from "./client-api";
import type {
  OwnedInspection,
  RequestScope,
  RecommendationRequestSession,
} from "./request-session";

const generationFailedMessage =
  "We couldn’t generate recommendations. Your trip preferences are still saved.";

export type WorkflowState = {
  scope: RequestScope;
  kind: "generating" | "following" | "pending" | "failure" | "quota" | "check" | "retry";
  message: string;
  resetAt?: string | null;
};
export type WorkflowIntent = "automatic" | "check" | "retry" | "reconcile";
type Options = {
  session: RecommendationRequestSession;
  ticket: OwnedInspection;
  proof: OwnedRecommendationStatus;
  hasProfile: boolean;
  intent: WorkflowIntent;
  refreshReady?: boolean;
  signal: AbortSignal;
  onState: (state: WorkflowState | null) => void;
  onMissingProfile: () => void;
  onComplete: () => Promise<void>;
};
function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** Active-visit orchestration over #52's session guards and #53's protected API. */
export class RecommendationGenerationWorkflow {
  private posts = new Map<string, Promise<RecommendationGenerationHttpResponse>>();
  private attempted = new Set<string>();
  private requests = new Map<string, string>();
  private states = new Map<string, WorkflowState>();
  private observations = new Map<string, { count: number; deadline: number; paused: boolean }>();
  private workIds = new Map<string, string>();
  private attemptVersions = new Map<string, number>();
  // A retry may still be counting while SQL retains the previous cancelled work ID.
  private retryTargets = new Map<string, string>();
  constructor(
    private io = {
      status: readStatus,
      generate: requestGeneration,
      wait,
      intervalMs: 2_000,
      maxObservations: 15,
      waitLimitMs: 60_000,
    },
    private cancelWork = requestCancellation,
  ) {}

  hasVisited() {
    return this.requests.size > 0;
  }

  canCancel(scope: RequestScope) {
    const key = `${scope.ownerId}:${scope.requestId}`;
    return this.workIds.has(key) || this.posts.has(key);
  }

  // Cancel may finish while the original generation POST is still waiting for Gemini.
  // Forget that POST so Retry can start a new one; increment the browser-only version
  // so old callbacks cannot update the UI. This helper does not write to the database.
  // SQL rejects old results using cancelled status (while cancelled)
  // or a different workId (on retry).
  private forgetAttempt(key: string) {
    this.attemptVersions.set(key, (this.attemptVersions.get(key) ?? 0) + 1);
    this.posts.delete(key);
    this.workIds.delete(key);
    this.retryTargets.delete(key);
  }

  async cancel(session: RecommendationRequestSession, scope: RequestScope) {
    const key = `${scope.ownerId}:${scope.requestId}`;
    const version = this.attemptVersions.get(key) ?? 0;
    const current = () => {
      const active = session.captureRequest();
      return (
        active?.ownerId === scope.ownerId &&
        active.requestId === scope.requestId &&
        active.epoch === scope.epoch &&
        (this.attemptVersions.get(key) ?? 0) === version
      );
    };
    // The backend assigns a workId when generation starts, but /generate may not
    // respond until Gemini finishes. If this tab does not know the workId yet,
    // read /resolve to obtain it, then send that workId and requestId to /cancel
    // without waiting for Gemini.
    let workId = this.workIds.get(key);
    if (!workId) {
      const proof = await this.io.status(AbortSignal.timeout(20_000));
      if (!current()) return false;
      if (proof.ownerId !== scope.ownerId) {
        session.verifyIdentity(proof.ownerId);
        throw new IdentityChanged(changedMessage);
      }
      if (proof.resolution.kind !== "in-progress" || proof.resolution.requestId !== scope.requestId)
        return false;
      workId = proof.resolution.workId;
      this.workIds.set(key, workId);
    }
    const result = await this.cancelWork({ requestId: scope.requestId, workId });
    if (!current()) return false;
    if (result.ownerId !== scope.ownerId) {
      session.verifyIdentity(result.ownerId);
      throw new IdentityChanged(changedMessage);
    }
    if (
      result.requestId !== scope.requestId ||
      result.workId !== workId ||
      result.kind !== "cancelled"
    )
      return false;
    if (
      session.getSnapshot().request?.kind === "ready" ||
      (this.workIds.has(key) && this.workIds.get(key) !== workId)
    )
      return false;
    // Detach the old POST, but do not claim that Gemini itself stopped processing.
    this.forgetAttempt(key);
    this.attempted.add(key);
    this.states.set(key, { scope, kind: "failure", message: generationFailedMessage });
    return session.cancelled(scope, workId);
  }

  async run(options: Options) {
    const { session, ticket, signal } = options;
    const scope = session.captureRequest();
    if (!scope || !session.current(ticket)) return;
    const key = `${scope.ownerId}:${scope.requestId}`;
    const initial = options.proof.resolution;
    let version = this.attemptVersions.get(key) ?? 0;
    const previousRequest = this.requests.get(scope.ownerId);
    const newRequest = previousRequest !== scope.requestId;
    this.requests.set(scope.ownerId, scope.requestId);
    const live = () => {
      const current = session.captureRequest();
      return (
        !signal.aborted &&
        (this.attemptVersions.get(key) ?? 0) === version &&
        session.current(ticket) &&
        current?.ownerId === scope.ownerId &&
        current.requestId === scope.requestId &&
        current.epoch === scope.epoch
      );
    };
    const emit = (kind: WorkflowState["kind"], message: string, resetAt?: string | null) => {
      if (live()) {
        const state = { scope, kind, message, resetAt };
        this.states.set(key, state);
        options.onState(state);
      }
    };
    // When /resolve reports cancelled on load, refresh, return/cross-tab rechecks or polling,
    // show the existing failure/retry screen instead of automatically starting generation.
    const showCancelled = () => {
      this.forgetAttempt(key);
      version = this.attemptVersions.get(key)!;
      this.attempted.add(key);
      emit("failure", generationFailedMessage);
    };
    const accept = (proof: OwnedRecommendationStatus) => {
      if (!live()) return false;
      if (proof.ownerId !== scope.ownerId) {
        session.verifyIdentity(proof.ownerId);
        throw new IdentityChanged(changedMessage);
      }
      session.confirm(ticket, proof);
      if (proof.resolution.kind === "missing-profile") {
        options.onState(null);
        options.onMissingProfile();
        return false;
      }
      if (proof.resolution.requestId !== scope.requestId) {
        const current = session.captureRequest();
        if (current)
          options.onState({
            scope: current,
            kind: "check",
            message:
              "Your saved trip preferences changed. Check their current status before continuing.",
          });
        return false;
      }
      if (proof.resolution.kind === "in-progress") this.workIds.set(key, proof.resolution.workId);
      else this.workIds.delete(key);
      return true;
    };
    const complete = async (proof: OwnedRecommendationStatus) => {
      if (proof.resolution.kind !== "ready" || !live()) return;
      session.workOutcome(scope, proof.resolution, proof);
      this.states.delete(key);
      options.onState(null);
      await options.onComplete();
    };
    const stopped = () =>
      emit(
        "retry",
        "Recommendations did not finish. Your trip preferences are still saved. You can retry generation.",
      );
    const follow = async (workId: string) => {
      this.workIds.set(key, workId);
      const observationKey = `${key}:${workId}`;
      let budget = this.observations.get(observationKey);
      // Only an explicit user check/retry starts a fresh observation budget.
      if (!budget || options.intent === "check" || options.intent === "retry") {
        budget = { count: 0, deadline: Date.now() + this.io.waitLimitMs, paused: false };
        this.observations.set(observationKey, budget);
      }
      const paused = () =>
        emit(
          "pending",
          "Recommendations are still in progress. Automatic status checks have paused; check again when you’re ready.",
        );
      if (
        budget.paused ||
        budget.count >= this.io.maxObservations ||
        Date.now() >= budget.deadline
      ) {
        paused();
        return;
      }
      emit(
        "following",
        "Recommendations for your saved trip preferences are in progress. Checking the existing work…",
      );
      const deadline = AbortSignal.timeout(Math.max(1, budget.deadline - Date.now()));
      const polling = AbortSignal.any([signal, deadline]);
      try {
        while (budget.count < this.io.maxObservations && Date.now() < budget.deadline && live()) {
          await this.io.wait(this.io.intervalMs, polling);
          if (!live()) return;
          budget.count++;
          const proof = await this.io.status(polling);
          if (!accept(proof)) return;
          const status = proof.resolution;
          if (status.kind === "ready") {
            await complete(proof);
            return;
          }
          if (status.kind === "cancelled") {
            showCancelled();
            return;
          }
          if (status.kind === "generation-required") {
            stopped();
            return;
          }
          if (status.kind !== "in-progress" || status.workId !== workId) break;
        }
      } catch (error) {
        // Owner verification invalidates this ticket before throwing. The active
        // page still needs that error to finish its explicit identity recovery.
        if (error instanceof IdentityChanged && !signal.aborted) throw error;
        if (!live()) return;
        budget.paused = true;
        if (error instanceof SessionLost) throw error;
        if (!deadline.aborted) throw error;
      }
      budget.paused = true;
      paused();
    };

    if (initial.kind === "ready") {
      this.workIds.delete(key);
      this.states.delete(key);
      options.onState(null);
      if (options.refreshReady) await complete(options.proof);
      return;
    }
    if (initial.kind === "in-progress") {
      await follow(initial.workId);
      return;
    }
    let post = this.posts.get(key);
    const retryTarget =
      initial.kind === "cancelled"
        ? { requestId: scope.requestId, workId: initial.workId }
        : undefined;
    if (retryTarget && !(post && this.retryTargets.get(key) === retryTarget.workId)) {
      showCancelled();
      post = undefined;
      if (options.intent !== "retry") return;
    }
    if (initial.kind !== "generation-required" && initial.kind !== "cancelled") return;
    this.workIds.delete(key);
    // Returning to the page rechecks state; it is not permission to retry failed work.
    if (options.intent === "reconcile" && !newRequest && !post) {
      const previous = this.states.get(key);
      // Fresh generation-required metadata means an old busy/pending notice is no longer true.
      if (previous && ["failure", "quota", "check", "retry"].includes(previous.kind))
        options.onState({ ...previous, scope });
      else stopped();
      return;
    }
    // A read retry may observe an issued POST, but must never start new work.
    if (options.intent === "check" && !post) {
      emit(
        "retry",
        "Your trip preferences are saved. Recommendations are not ready yet. You can retry generation.",
      );
      return;
    }
    if (!options.hasProfile && !post) return;
    if (!post) {
      if (options.intent !== "retry" && this.attempted.has(key)) {
        emit(
          "check",
          "A generation attempt was already made. Check its status before trying again.",
        );
        return;
      }
      this.attempted.add(key);
      // A delayed cancellation reply must not retire a retry that started after it.
      this.attemptVersions.set(key, ++version);
      if (retryTarget) this.retryTargets.set(key, retryTarget.workId);
      post = retryTarget ? this.io.generate(retryTarget) : this.io.generate();
      this.posts.set(key, post);
      const issued = post;
      // A cancelled POST may finish after retry has stored a different promise for this request.
      void post
        .finally(() => {
          if (this.posts.get(key) === issued) {
            this.posts.delete(key);
            this.retryTargets.delete(key);
          }
        })
        .catch(() => undefined);
    }
    emit(
      "generating",
      "Creating recommendations for your saved trip preferences. This may take a few minutes…",
    );
    let outcome: RecommendationGenerationHttpResponse | undefined;
    try {
      outcome = await post;
    } catch (error) {
      if (!live()) return;
      if (error instanceof SessionLost) throw error;
      // Transport/timeout/malformed replies do not prove server work failed.
    }
    if (!live()) return;
    const proof = await this.io.status(signal);
    if (!accept(proof)) return;
    const status = proof.resolution;
    // A refused retry keeps cancellation in SQL while preserving quota/counting feedback.
    const retryNotAdmitted =
      status.kind === "cancelled" &&
      retryTarget?.workId === status.workId &&
      outcome &&
      "kind" in outcome &&
      (outcome.kind === "allowance-exhausted" || outcome.kind === "token-count-failed") &&
      outcome.ownerId === scope.ownerId &&
      outcome.requestId === scope.requestId;
    if (status.kind === "cancelled" && !retryNotAdmitted) {
      showCancelled();
      return;
    }
    if (status.kind === "ready") {
      await complete(proof);
      return;
    }
    if (status.kind === "in-progress") {
      if (
        outcome &&
        "kind" in outcome &&
        outcome.kind === "in-progress" &&
        (outcome.ownerId !== scope.ownerId ||
          outcome.requestId !== scope.requestId ||
          outcome.workId !== status.workId)
      ) {
        emit("check", "The generation work changed. Check its current status before continuing.");
      } else await follow(status.workId);
      return;
    }
    if (
      !outcome ||
      "code" in outcome ||
      outcome.kind === "request-changed" ||
      outcome.kind === "missing-profile" ||
      outcome.ownerId !== scope.ownerId ||
      outcome.requestId !== scope.requestId
    ) {
      emit(
        "check",
        "We couldn’t confirm generation. Your trip preferences are still saved. Check the current status before trying again.",
      );
      return;
    }
    if (outcome.kind === "allowance-exhausted") {
      session.workOutcome(scope, { kind: "allowance-exhausted", requestId: scope.requestId });
      emit(
        "quota",
        "Your generation allowance is currently insufficient. Your saved recommendations remain available.",
        outcome.resetAt,
      );
    } else if (outcome.kind === "generation-failed" || outcome.kind === "token-count-failed") {
      session.workOutcome(scope, { kind: "generation-failed", requestId: scope.requestId });
      emit(
        "failure",
        outcome.kind === "token-count-failed"
          ? "Generation is temporarily unavailable because token counting could not be completed. Your trip preferences are still saved."
          : generationFailedMessage,
      );
    } else emit("check", "The generation result needs another status check before continuing.");
  }
}
