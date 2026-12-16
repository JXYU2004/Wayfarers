import { afterEach, describe, expect, it, vi } from "vitest";
import { RecommendationGenerationWorkflow } from "@/lib/recommendations/generation-workflow";
import { RecommendationRequestSession } from "@/lib/recommendations/request-session";
import { IdentityChanged, SessionLost, requestGeneration } from "@/lib/recommendations/client-api";
import type { OwnedRecommendationStatus } from "@/modules/recommendations/resolution-contract";
import type { RecommendationGenerationHttpResponse } from "@/modules/recommendations/generation-http-contract";
import { collection, currentRequestId, summary } from "../support/recommendations";
import { userId } from "../fixtures";

const workId = "83000000-0000-4000-8000-000000000001";
const otherRequest = "84000000-0000-4000-8000-000000000001";
const required: OwnedRecommendationStatus = {
  ownerId: userId,
  resolution: { kind: "generation-required", requestId: currentRequestId },
};
const pending: OwnedRecommendationStatus = {
  ownerId: userId,
  resolution: { kind: "in-progress", requestId: currentRequestId, workId },
};
const ready: OwnedRecommendationStatus = {
  ownerId: userId,
  resolution: { kind: "ready", requestId: currentRequestId, recommendation: summary() },
};
const completed: RecommendationGenerationHttpResponse = {
  kind: "ready",
  ownerId: userId,
  requestId: currentRequestId,
  recommendation: collection,
};
function setup(proof = required) {
  const session = new RecommendationRequestSession({ read: () => null, write: () => undefined });
  const ticket = session.identify(session.start(), userId)!;
  session.confirm(ticket, proof);
  const io = {
    status: vi
      .fn<(signal: AbortSignal) => Promise<OwnedRecommendationStatus>>()
      .mockResolvedValue(ready),
    generate: vi
      .fn<() => Promise<RecommendationGenerationHttpResponse>>()
      .mockResolvedValue(completed),
    wait: vi.fn<(ms: number, signal: AbortSignal) => Promise<void>>().mockResolvedValue(undefined),
    intervalMs: 2_000,
    maxObservations: 3,
    waitLimitMs: 60_000,
  };
  const abort = new AbortController();
  const options = {
    session,
    ticket,
    proof,
    hasProfile: true,
    intent: "automatic" as "automatic" | "check" | "retry",
    signal: abort.signal,
    onState: vi.fn(),
    onMissingProfile: vi.fn(),
    onComplete: vi.fn().mockResolvedValue(undefined),
  };
  const workflow = new RecommendationGenerationWorkflow(io);
  return { session, io, options, workflow, abort, run: () => workflow.run(options) };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("active recommendation workflow", () => {
  it.each(["generation-failed", "allowance-exhausted"] as const)(
    "returning preserves %s guidance without another automatic attempt",
    async (kind) => {
      const { run, io, options, workflow, session } = setup();
      io.generate.mockResolvedValue({
        kind,
        ownerId: userId,
        requestId: currentRequestId,
        resetAt: null,
      });
      io.status.mockResolvedValue(required);
      await run();
      const ticket = session.identify(session.start(), userId)!;
      session.confirm(ticket, required);
      await workflow.run({ ...options, ticket, intent: "reconcile" });
      expect(io.generate).toHaveBeenCalledTimes(1);
      expect(options.onState).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: kind === "generation-failed" ? "failure" : "quota" }),
      );
    },
  );

  it("returning cannot restart a paused observer, but an explicit status check can", async () => {
    const { run, io, options, workflow } = setup(pending);
    io.status.mockResolvedValue(pending);
    await run();
    await workflow.run({ ...options, intent: "reconcile" });
    await workflow.run({ ...options, intent: "reconcile" });
    expect(io.status).toHaveBeenCalledTimes(3);
    expect(options.onState).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "pending" }));
    await workflow.run({ ...options, intent: "check" });
    expect(io.status).toHaveBeenCalledTimes(6);
    expect(io.generate).not.toHaveBeenCalled();
  });

  it("a resumed observer keeps its original deadline", async () => {
    vi.useFakeTimers();
    const { run, io, options, workflow, session, abort } = setup(pending);
    io.status.mockImplementation(async () => {
      abort.abort();
      return pending;
    });
    await run();
    await vi.advanceTimersByTimeAsync(60_001);
    const ticket = session.identify(session.start(), userId)!;
    session.confirm(ticket, pending);
    await workflow.run({
      ...options,
      ticket,
      signal: new AbortController().signal,
      intent: "reconcile",
    });
    expect(io.status).toHaveBeenCalledTimes(1);
    expect(options.onState).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "pending" }));
  });

  it("returning after pending work ends offers retry instead of retaining a busy notice", async () => {
    const { run, io, options, workflow, session } = setup(pending);
    io.status.mockResolvedValue(pending);
    await run();
    const ticket = session.identify(session.start(), userId)!;
    session.confirm(ticket, required);
    await workflow.run({ ...options, ticket, proof: required, intent: "reconcile" });
    expect(options.onState).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "retry" }));
    expect(io.generate).not.toHaveBeenCalled();
  });

  it.each(["ready", "missing-profile"] as const)(
    "returning after %s can generate a newly verified saved request once",
    async (kind) => {
      const { run, io, options, workflow, session } = setup(
        kind === "ready" ? ready : { ownerId: userId, resolution: { kind: "missing-profile" } },
      );
      await run();
      const proof: OwnedRecommendationStatus = {
        ownerId: userId,
        resolution: { kind: "generation-required", requestId: otherRequest },
      };
      const ticket = session.identify(session.start(), userId)!;
      session.confirm(ticket, proof);
      io.status.mockResolvedValue({
        ...ready,
        resolution: {
          ...ready.resolution,
          kind: "ready",
          requestId: otherRequest,
          recommendation: summary(),
        },
      });
      await workflow.run({ ...options, ticket, proof, intent: "reconcile" });
      expect(io.generate).toHaveBeenCalledTimes(1);
      expect(options.onComplete).toHaveBeenCalledTimes(1);
      expect(session.getSnapshot().request?.completedRequestId).toBe(otherRequest);
    },
  );

  it("generates once for verified required work, confirms completion and reselects newest display", async () => {
    const { run, io, options, session } = setup();
    await run();
    expect(io.generate).toHaveBeenCalledTimes(1);
    expect(options.onComplete).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().request).toMatchObject({
      kind: "ready",
      currentRequestId,
      completedRequestId: currentRequestId,
    });
  });
  it.each(["ready", "missing-profile", "no-profile", "check"])(
    "does not POST on %s",
    async (kind) => {
      const { run, io, options } = setup(
        kind === "ready"
          ? ready
          : kind === "missing-profile"
            ? { ownerId: userId, resolution: { kind: "missing-profile" } }
            : required,
      );
      options.hasProfile = kind !== "no-profile";
      if (kind === "check") options.intent = "check";
      await run();
      expect(io.generate).not.toHaveBeenCalled();
      expect(options.onComplete).not.toHaveBeenCalled();
    },
  );
  it("shares a pending POST across invalidated effect tickets and never automatically loops", async () => {
    const { run, io, options, workflow, session } = setup();
    let release!: (value: RecommendationGenerationHttpResponse) => void;
    io.generate.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    io.status.mockResolvedValue(required);
    const first = run();
    const ticket = session.identify(session.start(), userId)!;
    session.confirm(ticket, required);
    const second = workflow.run({ ...options, ticket });
    expect(io.generate).toHaveBeenCalledTimes(1);
    release({ kind: "token-count-failed", ownerId: userId, requestId: currentRequestId });
    await Promise.all([first, second]);
    await workflow.run({ ...options, ticket });
    expect(io.generate).toHaveBeenCalledTimes(1);
    io.generate.mockResolvedValue(completed);
    await workflow.run({ ...options, ticket, intent: "retry" });
    // Only an explicit retry starts another attempt.
    expect(io.generate).toHaveBeenCalledTimes(2);
  });
  it.each(["check", "reconcile"] as const)(
    "%s keeps observing an already-issued POST without starting another attempt",
    async (intent) => {
      const { run, io, options, workflow, session } = setup();
      let release!: (value: RecommendationGenerationHttpResponse) => void;
      io.generate.mockImplementation(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
      const original = run();
      const ticket = session.identify(session.start(), userId)!;
      session.confirm(ticket, required);
      const retry = workflow.run({ ...options, ticket, hasProfile: false, intent });
      release(completed);
      await Promise.all([original, retry]);
      expect(io.generate).toHaveBeenCalledTimes(1);
      expect(options.onComplete).toHaveBeenCalledTimes(1);
      expect(session.getSnapshot().request?.kind).toBe("ready");
    },
  );
  it("follows matching existing work without POSTs or overlapping reads", async () => {
    const { run, io, options } = setup(pending);
    io.status.mockResolvedValueOnce(pending).mockResolvedValueOnce(ready);
    await run();
    expect(io.generate).not.toHaveBeenCalled();
    expect(io.wait).toHaveBeenCalledTimes(2);
    expect(io.status).toHaveBeenCalledTimes(2);
    expect(options.onComplete).toHaveBeenCalledTimes(1);
  });
  it("bounds pending observations and exposes a status retry without creating work", async () => {
    const { run, io, options, session } = setup(pending);
    io.status.mockResolvedValue(pending);
    await run();
    expect(io.status).toHaveBeenCalledTimes(3);
    expect(options.onState).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "pending" }));
    expect(session.getSnapshot().request?.kind).toBe("in-progress");
    expect(io.generate).not.toHaveBeenCalled();
  });
  it("stops following when work changes rather than following an unrelated work ID", async () => {
    const { run, io, options } = setup(pending);
    io.status.mockResolvedValue({
      ...pending,
      resolution: { kind: "in-progress", requestId: currentRequestId, workId: otherRequest },
    });
    await run();
    expect(io.status).toHaveBeenCalledTimes(1);
    expect(options.onState).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "pending" }));
  });
  it.each([null, "2026-12-22T08:00:00Z"])(
    "preserves nullable quota boundary %s without a retry loop",
    async (resetAt) => {
      const { run, io, options, session } = setup();
      io.generate.mockResolvedValue({
        kind: "allowance-exhausted",
        ownerId: userId,
        requestId: currentRequestId,
        resetAt,
      });
      io.status.mockResolvedValue(required);
      await run();
      expect(options.onState).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "quota", resetAt }),
      );
      expect(session.getSnapshot().request).toMatchObject({
        kind: "allowance-exhausted",
        completedRequestId: null,
      });
      expect(io.generate).toHaveBeenCalledTimes(1);
    },
  );
  it.each(["generation-failed", "token-count-failed"] as const)(
    "keeps %s unresolved",
    async (kind) => {
      const { run, io, options, session } = setup();
      io.generate.mockResolvedValue({ kind, ownerId: userId, requestId: currentRequestId });
      io.status.mockResolvedValue(required);
      await run();
      expect(options.onState).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "failure" }),
      );
      expect(session.getSnapshot().request?.kind).toBe("generation-failed");
      expect(options.onComplete).not.toHaveBeenCalled();
    },
  );
  it.each([ready, pending, required])(
    "reclassifies ambiguous transport failures without repeating POST",
    async (proof) => {
      const { run, io, options } = setup();
      io.generate.mockRejectedValue(new DOMException("Timed out", "TimeoutError"));
      io.status.mockResolvedValue(proof);
      await run();
      expect(io.generate).toHaveBeenCalledTimes(1);
      expect(io.status).toHaveBeenCalled();
      if (proof === ready) expect(options.onComplete).toHaveBeenCalledTimes(1);
      if (proof === required)
        expect(options.onState).toHaveBeenLastCalledWith(
          expect.objectContaining({ kind: "check" }),
        );
    },
  );
  it("does not apply a completion after unmount or an invalidated request", async () => {
    const { run, io, options, session, abort } = setup();
    io.generate.mockImplementation(async () => {
      abort.abort();
      session.saved(userId, session.captureIdentity(userId));
      return completed;
    });
    await run();
    expect(options.onComplete).not.toHaveBeenCalled();
    expect(io.status).not.toHaveBeenCalled();
    expect(session.getSnapshot().request?.completedRequestId).toBeNull();
  });
  it("keeps request changes unresolved and does not automatically start their generation", async () => {
    const { run, io, options, session } = setup();
    io.status.mockResolvedValue({
      ownerId: userId,
      resolution: { kind: "generation-required", requestId: otherRequest },
    });
    await run();
    expect(session.getSnapshot().request).toMatchObject({
      kind: "generation-required",
      currentRequestId: otherRequest,
      completedRequestId: null,
    });
    expect(options.onState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "check",
        scope: expect.objectContaining({ requestId: otherRequest }),
      }),
    );
    expect(options.onComplete).not.toHaveBeenCalled();
    expect(io.generate).toHaveBeenCalledTimes(1);
  });
  it("invalidates old owner data and propagates session loss", async () => {
    const changed = setup();
    changed.io.status.mockResolvedValue({ ...ready, ownerId: otherRequest });
    await expect(changed.run()).rejects.toBeInstanceOf(IdentityChanged);
    expect(changed.options.onComplete).not.toHaveBeenCalled();
    const lost = setup();
    lost.io.generate.mockRejectedValue(new SessionLost());
    await expect(lost.run()).rejects.toBeInstanceOf(SessionLost);
    expect(lost.io.status).not.toHaveBeenCalled();
  });
  it("propagates an owner change detected while observing pending work", async () => {
    const { run, io, options, session } = setup(pending);
    io.status.mockResolvedValue({ ...required, ownerId: otherRequest });
    await expect(run()).rejects.toBeInstanceOf(IdentityChanged);
    expect(session.getSnapshot().ownerId).toBe(otherRequest);
    expect(options.onComplete).not.toHaveBeenCalled();
    expect(io.status).toHaveBeenCalledTimes(1);
    expect(io.generate).not.toHaveBeenCalled();
  });
  it("propagates an owner change during the content refresh after pending completion", async () => {
    const { run, io, options, session } = setup(pending);
    options.onComplete.mockImplementation(async () => {
      session.verifyIdentity(otherRequest);
      throw new IdentityChanged("Browser identity changed");
    });
    await expect(run()).rejects.toBeInstanceOf(IdentityChanged);
    expect(options.onComplete).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().ownerId).toBe(otherRequest);
    expect(io.status).toHaveBeenCalledTimes(1);
    expect(io.generate).not.toHaveBeenCalled();
  });
  it("ignores a late session error after pending observation was unmounted", async () => {
    const { run, io, options, abort } = setup(pending);
    io.status.mockImplementation(async () => {
      abort.abort();
      throw new SessionLost("Old session response");
    });
    await expect(run()).resolves.toBeUndefined();
    expect(options.onComplete).not.toHaveBeenCalled();
    expect(options.onState).toHaveBeenCalledTimes(1);
    expect(io.generate).not.toHaveBeenCalled();
  });
});

describe("browser generation HTTP read", () => {
  it("uses the long timeout and sends no profile or identity body", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetch = vi.fn().mockResolvedValue(Response.json(completed));
    vi.stubGlobal("fetch", fetch);
    expect(await requestGeneration()).toEqual(completed);
    expect(timeout).toHaveBeenCalledWith(195_000);
    expect(fetch).toHaveBeenCalledWith(
      "/api/recommendations/generate",
      expect.objectContaining({ method: "POST", cache: "no-store" }),
    );
    expect(fetch.mock.calls[0][1]).not.toHaveProperty("body");
  });
  it.each([
    Response.json({}),
    Response.json(completed, { status: 202 }),
    Response.json({ code: "AUTH_UNAVAILABLE", message: "unavailable" }),
  ])("rejects malformed or mismatched responses", async (response) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(requestGeneration()).rejects.toThrow("couldn’t confirm");
  });
});
