import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runFollowUpExperiment } from "../../scripts/itinerary-follow-up-test";
import {
  prepareReselectionFixture,
  reselectionCaseNames,
} from "../../scripts/itinerary-reselection-fixture";
import { ItineraryFollowUpError } from "@/modules/itinerary/follow-up-provider-contract";
import {
  measureFollowUpRequest,
  prepareFollowUpRequest,
} from "@/modules/itinerary/follow-up-request";

const provider = vi.hoisted(() => ({ imported: vi.fn(), generate: vi.fn() }));
vi.mock("@/modules/itinerary/follow-up-server", () => {
  provider.imported();
  return { generateItineraryFollowUp: provider.generate };
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("GEMINI_API_KEY", "offline-reselection-key");
  vi.stubEnv("GEMINI_MODEL", "gemini-offline-test");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected real network");
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("validates all three reselection cases offline without credentials or a provider", async () => {
  const stdout = vi.fn(),
    stderr = vi.fn(),
    loadEnvironment = vi.fn();
  expect(await runFollowUpExperiment(["--reselection"], { stdout, stderr, loadEnvironment })).toBe(
    0,
  );
  const records = stderr.mock.calls.map(([text]) => JSON.parse(text));
  expect(records.map((r) => r.caseId)).toEqual([...reselectionCaseNames]);
  for (const r of records)
    expect(r).toMatchObject({
      mode: "offline",
      promptVersion: "itinerary-reselection-v1",
      model: null,
      usage: null,
      providerElapsedMs: null,
      outcome: "fixture-validated",
    });
  expect(stdout).not.toHaveBeenCalled();
  expect(loadEnvironment).not.toHaveBeenCalled();
  expect(provider.imported).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(reselectionCaseNames)(
  "runs only the requested %s using an injected fake provider",
  async (caseId) => {
    const f = prepareReselectionFixture(caseId),
      stdout = vi.fn(),
      stderr = vi.fn(),
      loadEnvironment = vi.fn();
    const generate = vi.fn(async (input, callbacks) => {
      expect(input).toEqual(f.input);
      callbacks.onDiagnostics({
        model: "gemini-offline-test",
        promptVersion: "itinerary-reselection-v1",
        inputSize: measureFollowUpRequest(prepareFollowUpRequest(input)),
        elapsedMs: 12,
        usage: { totalTokenCount: 0 },
        outcome: "success",
        httpStatus: 200,
      });
      return f.output;
    });
    expect(
      await runFollowUpExperiment(["--case", caseId, "--live"], {
        stdout,
        stderr,
        loadEnvironment,
        generate,
      }),
    ).toBe(0);
    expect(generate).toHaveBeenCalledOnce();
    expect(loadEnvironment).toHaveBeenCalledOnce();
    expect(JSON.parse(stdout.mock.calls[0][0])).toEqual(f.output);
    expect(JSON.parse(stderr.mock.calls[0][0])).toMatchObject({
      caseId,
      promptVersion: "itinerary-reselection-v1",
      usage: { totalTokenCount: 0 },
      outcome: "success",
    });
    expect(stderr.mock.calls.flat().join("")).not.toContain("offline-reselection-key");
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each([
  ["--reselection", "--live"],
  ["--reselection", "--case", "reselection-add"],
  ["--reselection", "--chat", "--live", "--max-calls", "2"],
  ["--chat", "--live", "--case", "reselection-add", "--max-calls", "2"],
])("rejects ambiguous/batched live arguments before environment loading (%#)", async (...args) => {
  const loadEnvironment = vi.fn(),
    generate = vi.fn();
  expect(
    await runFollowUpExperiment(args, {
      stdout: vi.fn(),
      stderr: vi.fn(),
      loadEnvironment,
      generate,
    }),
  ).toBe(1);
  expect(loadEnvironment).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps correct reselection labels on failure and never retries", async () => {
  const stderr = vi.fn(),
    stdout = vi.fn(),
    generate = vi.fn().mockRejectedValue(new ItineraryFollowUpError("timeout"));
  expect(
    await runFollowUpExperiment(["--case", "reselection-disjoint", "--live"], {
      stdout,
      stderr,
      generate,
      loadEnvironment: vi.fn(),
    }),
  ).toBe(1);
  expect(generate).toHaveBeenCalledOnce();
  expect(stdout).not.toHaveBeenCalled();
  expect(JSON.parse(stderr.mock.calls[0][0])).toMatchObject({
    promptVersion: "itinerary-reselection-v1",
    outcome: "timeout",
  });
});
