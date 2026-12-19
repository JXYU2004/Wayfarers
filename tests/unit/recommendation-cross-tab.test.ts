import { afterEach, describe, expect, it, vi } from "vitest";
import {
  listenForRecommendationChanges,
  recommendationChangeKey,
  sendRecommendationChange,
} from "@/lib/recommendations/cross-tab";

const ownerId = "11111111-1111-4111-8111-111111111111";
const senderId = "22222222-2222-4222-8222-222222222222";
const message = (sequence = 1) => ({ version: 1, senderId, sequence, kind: "saved", ownerId });

function setup() {
  const storage = { setItem: vi.fn() };
  const browser = Object.assign(new EventTarget(), { localStorage: storage, crypto });
  vi.stubGlobal("window", browser);
  const changed = vi.fn();
  const stop = listenForRecommendationChanges(changed);
  function event(key: string | null, newValue: string | null, storageArea: unknown = storage) {
    browser.dispatchEvent(Object.assign(new Event("storage"), { key, newValue, storageArea }));
  }
  return { storage, browser, changed, stop, event };
}

afterEach(() => vi.unstubAllGlobals());

describe("recommendation cross-tab notifications", () => {
  it("includes exact cancellation IDs as hints and rejects incomplete cancellation notices", () => {
    const { event, changed, storage } = setup();
    const cancellation = {
      kind: "cancelled" as const,
      ownerId,
      requestId: ownerId,
      workId: senderId,
    };
    sendRecommendationChange(cancellation);
    expect(JSON.parse(storage.setItem.mock.calls[0][1])).toMatchObject(cancellation);
    event(recommendationChangeKey, JSON.stringify({ ...message(), ...cancellation }));
    expect(changed).toHaveBeenCalledExactlyOnceWith(ownerId, expect.objectContaining(cancellation));
    event(recommendationChangeKey, JSON.stringify({ ...message(2), kind: "cancelled" }));
    expect(changed).toHaveBeenCalledTimes(1);
  });
  it("sends only the notification contract and does not notify its own document", () => {
    const { storage, changed, event } = setup();
    sendRecommendationChange({ kind: "saved", ownerId });
    const [key, raw] = storage.setItem.mock.calls[0];
    expect(key).toBe(recommendationChangeKey);
    const first = JSON.parse(raw);
    expect(first).toEqual({ ...message(first.sequence), senderId: expect.any(String) });
    event(key, raw);
    expect(changed).not.toHaveBeenCalled();
    sendRecommendationChange({ kind: "completed", ownerId });
    expect(JSON.parse(storage.setItem.mock.calls[1][1])).toMatchObject({
      senderId: first.senderId,
      sequence: first.sequence + 1,
      kind: "completed",
    });
  });

  it("accepts each sender's newer hints, ignores duplicates/reordering, and cleans up", () => {
    const { changed, event, stop } = setup();
    for (const sequence of [2, 2, 1, 3])
      event(recommendationChangeKey, JSON.stringify(message(sequence)));
    expect(changed.mock.calls).toEqual([[ownerId], [ownerId]]);
    stop();
    event(recommendationChangeKey, JSON.stringify(message(4)));
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("ignores malformed/unknown messages, other storage areas, drafts and ordinary cache writes", () => {
    const { changed, event } = setup();
    for (const raw of [
      "broken",
      "null",
      JSON.stringify({ ...message(), kind: "ready" }),
      JSON.stringify({ ...message(), sequence: 0 }),
      JSON.stringify({ ...message(), ownerId: "unknown" }),
      JSON.stringify({ ...message(), profile: { budget: "premium" } }),
    ])
      event(recommendationChangeKey, raw);
    event(recommendationChangeKey, JSON.stringify(message()), {});
    event("wayfarers:travel-profile:v2:draft", null);
    event(`wayfarers:recommendation-request:v1:${ownerId}`, "{}");
    expect(changed).not.toHaveBeenCalled();
  });

  it("reports relevant removals/clear as invalidations without inventing ready state", () => {
    const { changed, event } = setup();
    event(recommendationChangeKey, null);
    event(`wayfarers:recommendation-request:v1:${ownerId}`, null);
    event("wayfarers:recommendation-request:v1:invalid", null);
    event(null, null);
    expect(changed.mock.calls).toEqual([[null], [ownerId], [null]]);
  });

  it("does not throw when browser storage is unavailable", () => {
    const { storage, browser, changed, event } = setup();
    storage.setItem.mockImplementation(() => {
      throw new Error("blocked write");
    });
    expect(() => sendRecommendationChange({ kind: "saved", ownerId })).not.toThrow();
    Object.defineProperty(browser, "localStorage", {
      get() {
        throw new Error("blocked read");
      },
    });
    expect(() => event(recommendationChangeKey, JSON.stringify(message()))).not.toThrow();
    expect(changed).not.toHaveBeenCalled();
  });
});
