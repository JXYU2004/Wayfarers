import { beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../docs/stage-2/recommendation-example.json";
import { validProfile } from "../fixtures";
const mocks = vi.hoisted(() => ({ profile: vi.fn(), rpc: vi.fn(), generate: vi.fn() }));
vi.mock("@/modules/travel-profile/server", () => ({ loadTravelProfile: mocks.profile }));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock("@/modules/recommendations/server", async (original) => ({
  ...(await original<typeof import("@/modules/recommendations/server")>()),
  generateRecommendations: mocks.generate,
}));
import { discoverRecommendations } from "@/modules/recommendations/discovery-server";

const generationId = "11111111-1111-4111-8111-111111111111";
const leaseToken = "22222222-2222-4222-8222-222222222222";
const ready = () => ({ status: "ready", generationId, input: validProfile(), response: example });
const claimed = () => ({ status: "claimed", generationId, leaseToken, input: validProfile() });
const result = (data: unknown) => ({ data, error: null });
describe("saved-profile generation lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockReset();
    mocks.generate.mockReset();
    mocks.profile.mockResolvedValue({
      kind: "loaded",
      profile: { id: generationId, answers: validProfile() },
    });
  });
  it("reads persisted results without calling Gemini", async () => {
    mocks.rpc.mockResolvedValue(result(ready()));
    expect(await discoverRecommendations()).toEqual(ready());
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("load_my_recommendations");
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("a malformed read result can never turn GET into generation", async () => {
    mocks.rpc.mockResolvedValue(result(claimed()));
    expect((await discoverRecommendations()).status).toBe("unavailable");
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("overlapping requests call the provider once and persist before returning", async () => {
    let claims = 0;
    let complete!: (value: unknown) => void;
    mocks.generate.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "claim_my_recommendations")
        return result(++claims === 1 ? claimed() : { status: "pending" });
      if (name === "finish_my_recommendations") return result(true);
      return result(ready());
    });
    const first = discoverRecommendations(true);
    const second = discoverRecommendations(true);
    expect(await second).toEqual({ status: "pending" });
    expect(mocks.generate).toHaveBeenCalledExactlyOnceWith(validProfile());
    complete(example);
    expect(await first).toEqual(ready());
    expect(mocks.rpc).toHaveBeenCalledWith("finish_my_recommendations", {
      p_generation_id: generationId,
      p_lease_token: leaseToken,
      p_response: example,
    });
  });
  it("records sanitised failures independently of the saved profile", async () => {
    mocks.rpc.mockResolvedValueOnce(result(claimed())).mockResolvedValueOnce(result(true));
    mocks.generate.mockRejectedValue(new Error("private provider credential must never escape"));
    const state = await discoverRecommendations(true, true);
    expect(state.status).toBe("failed");
    expect(JSON.stringify(state)).not.toContain("private provider");
    expect(mocks.rpc).toHaveBeenLastCalledWith("finish_my_recommendations", {
      p_generation_id: generationId,
      p_lease_token: leaseToken,
      p_error_code: "provider",
    });
  });
  it("does not display an old generation after concurrent profile editing", async () => {
    mocks.rpc
      .mockResolvedValueOnce(result(claimed()))
      .mockResolvedValueOnce(result(true))
      .mockResolvedValueOnce(result({ status: "missing" }));
    mocks.generate.mockResolvedValue(example);
    expect(await discoverRecommendations(true)).toEqual({ status: "missing" });
  });
  it("fails closed for invalid cached/provider output", async () => {
    mocks.rpc.mockResolvedValue(result({ ...ready(), response: {} }));
    expect((await discoverRecommendations()).status).toBe("unavailable");
    expect(mocks.generate).not.toHaveBeenCalled();
    mocks.rpc
      .mockReset()
      .mockResolvedValueOnce(result(claimed()))
      .mockResolvedValueOnce(result(true));
    mocks.generate.mockResolvedValue({});
    expect((await discoverRecommendations(true)).status).toBe("failed");
  });
  it.each(["unauthenticated", "unavailable", "auth-unavailable", "storage-failed"])(
    "does not generate when profile retrieval is %s",
    async (kind) => {
      mocks.profile.mockResolvedValue({ kind });
      expect((await discoverRecommendations(true)).status).toBe(
        kind === "unauthenticated" ? "unauthenticated" : "unavailable",
      );
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.generate).not.toHaveBeenCalled();
    },
  );
});
