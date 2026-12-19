import type {
  OwnedRecommendationStatus,
  RecommendationStatus,
} from "@/modules/recommendations/resolution-contract";
import {
  applyRecommendationResolution,
  checkingRecommendationRequest,
  readRecommendationRequest,
  storeRecommendationRequest,
  type RecommendationRequestState,
} from "./request-state";
import { sendRecommendationChange, type RecommendationChange } from "./cross-tab";

type Inspection = Readonly<{ epoch: number; serial: number }>;
export type OwnedInspection = Inspection & { ownerId: string };
export type RequestScope = Readonly<{ ownerId: string; requestId: string; epoch: number }>;
export type RefreshReason = "initial" | "save" | "identity" | "return";
type Persistence = {
  read: typeof readRecommendationRequest;
  write: typeof storeRecommendationRequest;
};
type Snapshot = {
  ownerId: string | null;
  request: RecommendationRequestState | null;
  refresh: number;
  refreshReason: RefreshReason;
  revision: number;
};
type WorkOutcome =
  | Exclude<RecommendationStatus, { kind: "missing-profile" }>
  | { kind: "generation-failed"; requestId: string }
  | { kind: "allowance-exhausted"; requestId: string };

/** Per-browser, per-provider memory. Epochs reject replies; they never identify server requests. */
export class RecommendationRequestSession {
  private epoch = 0;
  private serial = 0;
  private lastIdentityHint: string | null | undefined;
  private records = new Map<string, RecommendationRequestState>();
  private announcedCompletions = new Set<string>();
  private listeners = new Set<() => void>();
  private activeRead: Inspection | null = null;
  private recheckQueued = false;
  private recheckTimer?: ReturnType<typeof setTimeout>;
  private snapshot: Snapshot = {
    ownerId: null,
    request: null,
    refresh: 0,
    refreshReason: "initial",
    revision: 0,
  };
  constructor(
    private persistence: Persistence = {
      read: readRecommendationRequest,
      write: storeRecommendationRequest,
    },
    private notify: (change: RecommendationChange) => void = sendRecommendationChange,
  ) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch, revision: this.snapshot.revision + 1 };
    this.listeners.forEach((listener) => listener());
  }
  private refresh(reason: RefreshReason) {
    clearTimeout(this.recheckTimer);
    this.recheckTimer = undefined;
    this.recheckQueued = false;
    this.activeRead = null;
    this.publish({ refresh: this.snapshot.refresh + 1, refreshReason: reason });
  }
  /** Shared return/invalidation entry point; this is neither a save nor a generation retry. */
  reconcile() {
    this.serial++; // Reject outstanding observations as soon as a recheck is requested.
    this.recheckQueued = true;
    this.scheduleRecheck();
  }
  private scheduleRecheck() {
    if (this.activeRead || this.recheckTimer || !this.recheckQueued) return;
    // Returning to one tab can fire both visibility and focus events.
    // Wait 150 ms so those notifications cause one backend recheck instead of fetching twice.
    // This groups events; it is not an HTTP request timeout.
    this.recheckTimer = setTimeout(() => {
      this.recheckTimer = undefined;
      if (!this.activeRead) this.refresh("return");
    }, 150);
  }
  // Mark profile/status/content fetching as active so return events queue a follow-up instead of restarting it.
  startRead() {
    const ticket = this.start();
    this.activeRead = ticket;
    return ticket;
  }
  // Mark this read as finished, then schedule one follow-up if an update arrived while it was running.
  finishRead(ticket: Inspection) {
    if (this.activeRead !== ticket) return;
    this.activeRead = null;
    // One follow-up handles all invalidations received during the preceding read.
    this.scheduleRecheck();
  }
  private previous(ownerId: string) {
    try {
      return this.records.get(ownerId) ?? this.persistence.read(ownerId);
    } catch {
      return null;
    }
  }
  private put(request: RecommendationRequestState) {
    this.records.set(request.ownerId, request);
    try {
      this.persistence.write(request);
    } catch {
      /* Memory remains authoritative for this visit. */
    }
    this.publish({ ownerId: request.ownerId, request });
  }
  verifyIdentity(ownerId: string | null) {
    if (ownerId === this.snapshot.ownerId) return;
    this.epoch++;
    this.serial++;
    if (ownerId) {
      const request = checkingRecommendationRequest(ownerId, this.previous(ownerId));
      this.records.set(ownerId, request);
      this.publish({ ownerId, request });
    } else this.publish({ ownerId: null, request: null });
  }
  identityHint(ownerId: string | null) {
    const changed = this.lastIdentityHint !== undefined && this.lastIdentityHint !== ownerId;
    this.lastIdentityHint = ownerId;
    if (
      (this.snapshot.ownerId && ownerId !== this.snapshot.ownerId) ||
      (!this.snapshot.ownerId && changed)
    ) {
      this.epoch++;
      this.serial++;
      this.verifyIdentity(null);
      this.refresh("identity");
    }
  }
  identityVersion() {
    return this.epoch;
  }
  captureIdentity(ownerId: string, expectedEpoch = this.epoch) {
    if (expectedEpoch !== this.epoch) return null;
    this.verifyIdentity(ownerId);
    return { ownerId, epoch: this.epoch };
  }
  saved(ownerId: string, receipt: { ownerId: string; epoch: number } | null) {
    if (
      !receipt ||
      receipt.ownerId !== ownerId ||
      receipt.epoch !== this.epoch ||
      ownerId !== this.snapshot.ownerId
    ) {
      // A confirmed save must refresh an already-open destination even if an
      // identity hint invalidated its receipt. Never reactivate a previous owner.
      if (!this.snapshot.ownerId || this.snapshot.ownerId === ownerId) {
        this.epoch++;
        this.serial++;
        if (this.snapshot.ownerId === ownerId)
          this.put(checkingRecommendationRequest(ownerId, this.previous(ownerId)));
        this.refresh("save");
      }
      this.notify({ kind: "saved", ownerId });
      return false;
    }
    this.epoch++;
    this.serial++;
    this.put(checkingRecommendationRequest(ownerId, this.previous(ownerId)));
    this.refresh("save");
    this.notify({ kind: "saved", ownerId });
    return true;
  }
  start(): Inspection {
    this.serial++;
    if (this.snapshot.ownerId)
      this.put(
        checkingRecommendationRequest(this.snapshot.ownerId, this.previous(this.snapshot.ownerId)),
      );
    return { epoch: this.epoch, serial: this.serial };
  }
  current(ticket: Inspection) {
    return ticket.epoch === this.epoch && ticket.serial === this.serial;
  }
  identify(ticket: Inspection, ownerId: string): OwnedInspection | null {
    if (!this.current(ticket)) return null;
    this.verifyIdentity(ownerId);
    return { epoch: this.epoch, serial: this.serial, ownerId };
  }
  confirm(ticket: OwnedInspection, proof: OwnedRecommendationStatus) {
    if (
      !this.current(ticket) ||
      ticket.ownerId !== this.snapshot.ownerId ||
      proof.ownerId !== ticket.ownerId
    )
      return false;
    this.put(
      applyRecommendationResolution(proof.ownerId, proof.resolution, this.previous(proof.ownerId)),
    );
    return true;
  }
  failed(ticket: OwnedInspection) {
    if (!this.current(ticket) || ticket.ownerId !== this.snapshot.ownerId) return false;
    const state = this.previous(ticket.ownerId);
    this.put({
      ...checkingRecommendationRequest(ticket.ownerId, state),
      kind: "lookup-failed",
      currentRequestId: state?.currentRequestId ?? null,
    });
    return true;
  }
  captureRequest(): RequestScope | null {
    const { ownerId, request } = this.snapshot;
    return ownerId && request?.currentRequestId
      ? { ownerId, requestId: request.currentRequestId, epoch: this.epoch }
      : null;
  }
  /** Only a confirmed cancellation updates this tab and notifies the others. */
  cancelled(scope: RequestScope, workId: string) {
    if (!this.workOutcome(scope, { kind: "cancelled", requestId: scope.requestId, workId }))
      return false;
    this.serial++; // Reject callbacks that were waiting for the cancelled attempt.
    this.notify({ kind: "cancelled", ownerId: scope.ownerId, requestId: scope.requestId, workId });
    this.refresh("return");
    return true;
  }
  /** Apply workflow outcomes only for the current verified owner and saved request. */
  workOutcome(scope: RequestScope, outcome: WorkOutcome, confirmation?: OwnedRecommendationStatus) {
    const active = this.snapshot.request;
    if (
      scope.epoch !== this.epoch ||
      scope.ownerId !== this.snapshot.ownerId ||
      scope.requestId !== active?.currentRequestId ||
      outcome.requestId !== scope.requestId
    )
      return false;
    if (outcome.kind === "ready") {
      if (
        confirmation?.ownerId !== scope.ownerId ||
        confirmation.resolution.kind !== "ready" ||
        confirmation.resolution.requestId !== scope.requestId ||
        confirmation.resolution.recommendation.id !== outcome.recommendation.id
      )
        return false;
      this.put(applyRecommendationResolution(scope.ownerId, confirmation.resolution, active));
      // Notify once when the workflow accepts a completion, not on start()/confirm() reads.
      const completion = `${scope.ownerId}:${outcome.recommendation.id}`;
      if (!this.announcedCompletions.has(completion)) {
        this.announcedCompletions.add(completion);
        this.notify({ kind: "completed", ownerId: scope.ownerId });
      }
    } else if (outcome.kind === "generation-failed" || outcome.kind === "allowance-exhausted") {
      this.put({ ...active, kind: outcome.kind });
    } else this.put(applyRecommendationResolution(scope.ownerId, outcome, active));
    return true;
  }
}
