import { afterEach, describe, expect, it, vi } from "vitest";
import { RecommendationRequestSession } from "@/lib/recommendations/request-session";
import {
  recommendationDirty,
  type RecommendationRequestState,
} from "@/lib/recommendations/request-state";
import type {
  OwnedRecommendationStatus,
  RecommendationStatus,
} from "@/modules/recommendations/resolution-contract";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const a = "33333333-3333-4333-8333-333333333333";
const b = "44444444-4444-4444-8444-444444444444";
const generation = "55555555-5555-4555-8555-555555555555";
const ready = (requestId = a): Extract<RecommendationStatus, { kind: "ready" }> => ({
  kind: "ready",
  requestId,
  recommendation: { id: generation, createdAt: "2026-12-13T12:00:00Z", tripName: "Trip" },
});
const proof = (resolution: RecommendationStatus, ownerId = owner): OwnedRecommendationStatus => ({
  ownerId,
  resolution,
});
function setup(blocked = false) {
  const records = new Map<string, RecommendationRequestState>();
  const notify = vi.fn();
  const session = new RecommendationRequestSession(
    {
      read: (id) => {
        if (blocked) throw new Error("blocked");
        return records.get(id) ?? null;
      },
      write: (state) => {
        if (blocked) throw new Error("blocked");
        records.set(state.ownerId, state);
      },
    },
    notify,
  );
  function inspect(ownerId = owner) {
    return session.identify(session.start(), ownerId)!;
  }
  return { session, records, inspect, notify };
}

afterEach(() => vi.useRealTimers());

describe("cross-tab sending", () => {
  it("confirmed cancellation invalidates callbacks, preserves dirty state and notifies once", () => {
    const { session, inspect, notify } = setup(true);
    const ticket = inspect();
    session.confirm(ticket, proof({ kind: "in-progress", requestId: a, workId: b }));
    const scope = session.captureRequest()!;
    expect(session.cancelled(scope, b)).toBe(true);
    expect(session.current(ticket)).toBe(false);
    expect(session.getSnapshot().request).toMatchObject({
      kind: "cancelled",
      currentRequestId: a,
    });
    expect(recommendationDirty(session.getSnapshot().request!)).toBe(true);
    expect(notify).toHaveBeenCalledExactlyOnceWith({
      kind: "cancelled",
      ownerId: owner,
      requestId: a,
      workId: b,
    });
    session.verifyIdentity(other);
    expect(session.cancelled(scope, b)).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it("notifies a confirmed save even when its local identity receipt was invalidated", () => {
    const { session, inspect, notify } = setup(true);
    session.confirm(inspect(), proof(ready()));
    const receipt = session.captureIdentity(owner);
    session.saved(owner, receipt);
    session.saved(owner, null);
    expect(notify.mock.calls).toEqual([
      [{ kind: "saved", ownerId: owner }],
      [{ kind: "saved", ownerId: owner }],
    ]);
  });

  it("sends a verified work completion once, but never sends on ordinary reads or failures", () => {
    const { session, inspect, notify } = setup();
    session.confirm(inspect(), proof(ready()));
    const ticket = inspect();
    session.failed(ticket);
    session.confirm(inspect(), proof({ kind: "generation-required", requestId: b }));
    const scope = session.captureRequest()!;
    session.workOutcome(scope, { kind: "generation-failed", requestId: b });
    expect(session.workOutcome(scope, ready(b))).toBe(false);
    expect(notify).not.toHaveBeenCalled();
    session.workOutcome(scope, ready(b), proof(ready(b)));
    session.workOutcome(scope, ready(b), proof(ready(b)));
    session.confirm(inspect(), proof(ready(b)));
    expect(notify.mock.calls).toEqual([[{ kind: "completed", ownerId: owner }]]);
  });
});

describe("return reconciliation", () => {
  it("invalidates old replies immediately and combines a return event burst", async () => {
    vi.useFakeTimers();
    const { session, inspect } = setup(true);
    const old = inspect();
    session.confirm(old, proof(ready()));
    session.reconcile();
    session.reconcile();
    session.reconcile();
    expect(session.confirm(old, proof(ready()))).toBe(false);
    expect(session.getSnapshot().refresh).toBe(0);
    await vi.advanceTimersByTimeAsync(150);
    expect(session.getSnapshot()).toMatchObject({
      refresh: 1,
      refreshReason: "return",
      ownerId: owner,
    });
  });

  it("queues one follow-up during a slow read instead of dropping invalidations", async () => {
    vi.useFakeTimers();
    const { session } = setup();
    const read = session.startRead();
    session.reconcile();
    session.reconcile();
    await vi.advanceTimersByTimeAsync(500);
    expect(session.getSnapshot().refresh).toBe(0);
    expect(session.current(read)).toBe(false);
    session.finishRead(read);
    await vi.advanceTimersByTimeAsync(150);
    expect(session.getSnapshot()).toMatchObject({ refresh: 1, refreshReason: "return" });
    const next = session.startRead();
    session.finishRead(read);
    session.reconcile();
    await vi.advanceTimersByTimeAsync(500);
    expect(session.getSnapshot().refresh).toBe(1);
    session.finishRead(next);
    await vi.advanceTimersByTimeAsync(150);
    expect(session.getSnapshot().refresh).toBe(2);
  });

  it("a confirmed save supersedes a scheduled return without another refresh", async () => {
    vi.useFakeTimers();
    const { session, inspect } = setup();
    session.confirm(inspect(), proof(ready()));
    session.reconcile();
    session.saved(owner, session.captureIdentity(owner));
    await vi.advanceTimersByTimeAsync(500);
    expect(session.getSnapshot()).toMatchObject({ refresh: 1, refreshReason: "save" });
  });
});

describe("verified recommendation request session", () => {
  it("schedules server verification after a confirmed save without claiming an unverified owner", () => {
    const { session } = setup(true);
    const before = session.getSnapshot().refresh;
    expect(session.saved(owner, null)).toBe(false);
    expect(session.getSnapshot().refresh).toBe(before + 1);
    expect(session.getSnapshot().ownerId).toBeNull();
    expect(session.getSnapshot().request).toBeNull();
  });
  it("keeps useful state in memory across saves when every storage operation fails", () => {
    const { session, inspect } = setup(true);
    session.confirm(inspect(), proof(ready()));
    const receipt = session.captureIdentity(owner)!;
    expect(session.saved(owner, receipt)).toBe(true);
    session.confirm(inspect(), proof({ kind: "generation-required", requestId: b }));
    expect(session.getSnapshot().request).toMatchObject({
      currentRequestId: b,
      completedRequestId: a,
      resolvedGenerationId: generation,
    });
    expect(recommendationDirty(session.getSnapshot().request!)).toBe(true);
  });

  it("invalidates an old completion when a newer save is confirmed", () => {
    const { session, inspect } = setup();
    const delayed = inspect();
    session.saved(owner, session.captureIdentity(owner)!);
    const current = inspect();
    session.confirm(current, proof({ kind: "generation-required", requestId: b }));
    expect(session.confirm(delayed, proof(ready(a)))).toBe(false);
    expect(session.getSnapshot().request).toMatchObject({
      currentRequestId: b,
      kind: "generation-required",
    });
  });

  it("keeps the latest server classification pending even while an older completed generation exists", () => {
    const { session, inspect } = setup();
    session.confirm(inspect(), proof(ready(a)));
    const oldWork = session.captureRequest()!;
    session.confirm(inspect(), proof({ kind: "generation-required", requestId: b }));
    expect(session.workOutcome(oldWork, ready(a), proof(ready(a)))).toBe(false);
    expect(session.getSnapshot().request).toMatchObject({
      currentRequestId: b,
      completedRequestId: a,
      kind: "generation-required",
    });
    expect(recommendationDirty(session.getSnapshot().request!)).toBe(true);
  });

  it("never restores a persisted clean classification before current server verification", () => {
    const { session, inspect } = setup();
    session.confirm(inspect(), proof(ready()));
    const ticket = inspect();
    expect(session.getSnapshot().request?.kind).toBe("checking");
    session.failed(ticket);
    expect(session.getSnapshot().request?.kind).toBe("lookup-failed");
    expect(recommendationDirty(session.getSnapshot().request!)).toBe(true);
  });

  it("drops active owner state on identity changes and rejects both old replies and old save receipts", () => {
    const { session, inspect } = setup();
    const oldReply = inspect();
    session.confirm(oldReply, proof(ready()));
    const oldSave = session.captureIdentity(owner)!;
    session.identityHint(owner);
    session.identityHint(other);
    expect(session.getSnapshot().ownerId).toBeNull();
    expect(session.getSnapshot().request).toBeNull();
    expect(session.confirm(oldReply, proof(ready()))).toBe(false);
    session.verifyIdentity(other);
    expect(session.saved(owner, oldSave)).toBe(false);
    expect(session.getSnapshot().request?.completedRequestId).toBeNull();
    session.verifyIdentity(null);
    expect(session.getSnapshot().request).toBeNull();
  });

  it("rejects mismatched owner proofs without establishing completion", () => {
    const { session, inspect } = setup();
    expect(session.confirm(inspect(), proof(ready(), other))).toBe(false);
    expect(session.getSnapshot().request?.kind).toBe("checking");
  });

  it.each(["in-progress", "generation-failed", "allowance-exhausted"] as const)(
    "keeps %s unresolved until a current matching completion is independently confirmed",
    (kind) => {
      const { session, inspect } = setup();
      session.confirm(inspect(), proof({ kind: "generation-required", requestId: b }));
      const scope = session.captureRequest()!;
      const outcome =
        kind === "in-progress" ? { kind, requestId: b, workId: a } : { kind, requestId: b };
      expect(session.workOutcome(scope, outcome)).toBe(true);
      expect(recommendationDirty(session.getSnapshot().request!)).toBe(true);
      expect(session.workOutcome(scope, ready(b))).toBe(false);
      expect(session.workOutcome(scope, ready(b), proof(ready(a)))).toBe(false);
      expect(session.workOutcome(scope, ready(b), proof(ready(b), other))).toBe(false);
      expect(session.workOutcome(scope, ready(b), proof(ready(b)))).toBe(true);
      const completed = session.getSnapshot().request;
      expect(session.workOutcome(scope, ready(b), proof(ready(b)))).toBe(true);
      expect(session.getSnapshot().request).toEqual(completed);
      expect(recommendationDirty(session.getSnapshot().request!)).toBe(false);
    },
  );
});
