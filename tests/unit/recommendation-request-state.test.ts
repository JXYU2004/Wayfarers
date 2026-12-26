import { describe, expect, it } from "vitest";
import response from "../../docs/stage-2/recommendation-example.json";
import {
  applyRecommendationResolution,
  checkingRecommendationRequest,
  readRecommendationRequest,
  recommendationDirty,
  recommendationRequestKey,
  storeRecommendationRequest,
} from "@/lib/recommendations/request-state";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const a = "33333333-3333-4333-8333-333333333333";
const b = "44444444-4444-4444-8444-444444444444";
const c = "55555555-5555-4555-8555-555555555555";
const generation = "66666666-6666-4666-8666-666666666666";
const ready = (requestId = a) => ({
  kind: "ready" as const,
  requestId,
  recommendation: { id: generation, createdAt: "2026-12-13T12:00:00Z", tripName: "Trip", response },
});

describe("owner-scoped recommendation handoff state", () => {
  it("retains cancellation as unresolved backend state without inventing a completion", () => {
    const state = applyRecommendationResolution(
      owner,
      { kind: "cancelled", requestId: a, workId: b },
      null,
    );
    expect(state.kind).toBe("cancelled");
    expect(state.currentRequestId).toBe(a);
    expect(recommendationDirty(state)).toBe(true);
  });

  it("does not classify a confirmed save as changed or reuse an old clean classification before resolution", () => {
    const complete = applyRecommendationResolution(owner, ready(), null);
    const checking = checkingRecommendationRequest(owner, complete);
    expect(checking.currentRequestId).toBeNull();
    expect(checking.completedRequestId).toBe(a);
    expect(recommendationDirty(checking)).toBeNull();
  });

  it("follows server IDs for A to B to A, without a profile JSON baseline", () => {
    const first = applyRecommendationResolution(owner, ready(a), null);
    const changed = applyRecommendationResolution(
      owner,
      { kind: "generation-required", requestId: b },
      first,
    );
    const back = applyRecommendationResolution(
      owner,
      { kind: "generation-required", requestId: c },
      changed,
    );
    expect(back.currentRequestId).toBe(c);
    expect(back.completedRequestId).toBe(a);
    expect(back.resolvedGenerationId).toBe(generation);
    expect(recommendationDirty(back)).toBe(true);
    expect(Object.keys(back).sort()).toEqual([
      "completedRequestId",
      "currentRequestId",
      "kind",
      "ownerId",
      "resolvedGenerationId",
      "version",
    ]);
  });

  it("keeps in-progress work unresolved and makes repeated current ready results harmless", () => {
    const pending = applyRecommendationResolution(
      owner,
      { kind: "in-progress", requestId: a, workId: b },
      null,
    );
    expect(recommendationDirty(pending)).toBe(true);
    const complete = applyRecommendationResolution(owner, ready(), pending);
    expect(recommendationDirty(complete)).toBe(false);
    expect(applyRecommendationResolution(owner, ready(), complete)).toEqual(complete);
  });

  it("does not mark a request clean when the same previously completed ID requires generation again", () => {
    const complete = applyRecommendationResolution(owner, ready(), null);
    const evicted = applyRecommendationResolution(
      owner,
      { kind: "generation-required", requestId: a },
      complete,
    );
    expect(evicted.currentRequestId).toBe(evicted.completedRequestId);
    expect(recommendationDirty(evicted)).toBe(true);
  });

  it("does not borrow completion from another owner or invent completion for a missing profile", () => {
    const foreign = applyRecommendationResolution(other, ready(), null);
    const missing = applyRecommendationResolution(owner, { kind: "missing-profile" }, foreign);
    expect(missing.ownerId).toBe(owner);
    expect(missing.completedRequestId).toBeNull();
    expect(missing.resolvedGenerationId).toBeNull();
    expect(recommendationDirty(missing)).toBeNull();
  });

  it("persists only the six identity/status fields under the verified owner's key", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const state = applyRecommendationResolution(owner, ready(), null);
    storeRecommendationRequest(state, storage);
    expect(values.size).toBe(1);
    expect(readRecommendationRequest(owner, storage)).toEqual(state);
    expect(readRecommendationRequest(other, storage)).toBeNull();
    values.set(recommendationRequestKey(other), values.get(recommendationRequestKey(owner))!);
    expect(readRecommendationRequest(other, storage)).toBeNull();
    expect([...values.values()].every((value) => !value.includes("categories"))).toBe(true);
  });

  it("ignores invalid persistence and tolerates blocked local storage without changing resolution truth", () => {
    expect(
      readRecommendationRequest(owner, { getItem: () => "broken", setItem: () => {} }),
    ).toBeNull();
    const state = applyRecommendationResolution(owner, ready(), null);
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => storeRecommendationRequest(state, blocked)).not.toThrow();
    expect(recommendationDirty(state)).toBe(false);
  });
});
