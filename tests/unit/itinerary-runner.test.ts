import { afterEach, beforeEach, expect, it, vi } from "vitest";
import baseline from "../../docs/stage-3/experiments/initial-baseline.json" with { type: "json" };
import { runItineraryTest, itineraryExperimentCases } from "../../scripts/itinerary-test";
import { prepareItineraryFixture } from "../../scripts/itinerary-fixture";
import {
  INITIAL_ITINERARY_PROMPT_VERSION,
  getInitialItineraryPrompt,
} from "@/modules/itinerary/prompt";
import { ItineraryGenerationError } from "@/modules/itinerary/provider-contract";
import {
  measureInitialItineraryRequest,
  prepareInitialItineraryRequest,
} from "@/modules/itinerary/request";

const provider = vi.hoisted(() => ({ imported: vi.fn(), generate: vi.fn() }));
vi.mock("@/modules/itinerary/server", () => {
  provider.imported();
  return { generateInitialItinerary: provider.generate };
});
const stdout = vi.fn();
const stderr = vi.fn();
const generate = vi.fn();
const loadEnvironment = vi.fn();
const options = { stdout, stderr, generate, loadEnvironment };
const { input, output } = prepareItineraryFixture(baseline);
const inputSize = measureInitialItineraryRequest(prepareInitialItineraryRequest(input));
const events = () => stderr.mock.calls.map(([text]) => JSON.parse(text));
const diagnostics = () => ({
  model: "gemini-offline-test",
  promptVersion: INITIAL_ITINERARY_PROMPT_VERSION,
  inputSize,
  elapsedMs: 12,
  usage: { totalTokenCount: 123 },
  outcome: "success",
  httpStatus: 200,
});

beforeEach(() => {
  vi.clearAllMocks();
  generate.mockReset().mockResolvedValue(output);
  loadEnvironment.mockReset();
  vi.stubEnv("GEMINI_API_KEY", "offline-runner-key");
  vi.stubEnv("GEMINI_MODEL", "gemini-offline-test");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Network must not run in runner tests");
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("shows help without importing the provider, reading credentials or attempting an experiment", async () => {
  expect(await runItineraryTest(["--help"], options)).toBe(0);
  expect(stderr.mock.calls[0][0]).toContain("Offline mode");
  expect(generate).not.toHaveBeenCalled();
  expect(loadEnvironment).not.toHaveBeenCalled();
  expect(provider.imported).not.toHaveBeenCalled();
  expect(stdout).not.toHaveBeenCalled();
});

it.each([[], ["--case", "baseline"]].map((args) => ({ args })))(
  "defaults to validating actual input/output fixtures offline ($args)",
  async ({ args }) => {
    expect(await runItineraryTest(args, { ...options, generate: undefined })).toBe(0);
    expect(loadEnvironment).not.toHaveBeenCalled();
    expect(provider.imported).not.toHaveBeenCalled();
    expect(provider.generate).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(stdout).not.toHaveBeenCalled();
    expect(events()).toEqual([
      expect.objectContaining({
        event: "itinerary-experiment",
        mode: "offline",
        caseId: "baseline",
        model: null,
        promptVersion: INITIAL_ITINERARY_PROMPT_VERSION,
        schemaVersion: "stage-3.1",
        inputSize,
        providerElapsedMs: null,
        usage: null,
        outcome: "fixture-validated",
      }),
    ]);
  },
);

it.each([
  ["--case", "../../.env.local", "--live"],
  ["--case", "unknown"],
  ["--unknown-secret-argument"],
  ["--case"],
  ["unexpected-secret-positional"],
  ["--prompt", "../../.env.local", "--live"],
  ["--prompt", "unknown-secret-argument"],
  ["--all", "--live"],
  ["--all", "--case", "baseline"],
  ["--all", "--prompt", "v2", "--live"],
  ["--all", "--prompt", "v3", "--live"],
  ["--all", "--prompt", "v4", "--live"],
  ["--all", "--prompt", "v5", "--live"],
])(
  "rejects unsupported arguments without echoing them or reading credentials (%#)",
  async (...args) => {
    expect(await runItineraryTest(args as string[], options)).toBe(1);
    expect(loadEnvironment).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(stdout).not.toHaveBeenCalled();
    expect(events()[0]).toMatchObject({
      caseId: null,
      inputSize: null,
      outcome: "invalid-arguments",
    });
    expect(stderr.mock.calls.flat().join("")).not.toMatch(
      /unknown-secret-argument|unexpected-secret-positional|\.env\.local/,
    );
  },
);

it.each(["not JSON", '{"source":{}}'])(
  "rejects invalid fixtures before loading environment or generating (%#)",
  async (text) => {
    expect(await runItineraryTest(["--live"], { ...options, readFixture: async () => text })).toBe(
      1,
    );
    expect(loadEnvironment).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(events()[0]).toMatchObject({ outcome: "invalid-fixture", usage: null });
  },
);

it("rejects mixed source references before a mocked live run", async () => {
  const fixture = structuredClone(baseline);
  fixture.selection.recommendationId = "22222222-2222-4222-8222-222222222222";
  expect(
    await runItineraryTest(["--live"], {
      ...options,
      readFixture: async () => JSON.stringify(fixture),
    }),
  ).toBe(1);
  expect(loadEnvironment).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
  expect(events()[0].outcome).toBe("invalid-fixture");
});

// All --live paths here use injected provider/environment doubles, never Gemini.
it("runs one case only after explicit live opt-in, preserving the complete original inputs", async () => {
  generate.mockImplementation(async (_, callbacks) => {
    callbacks.onDiagnostics(diagnostics());
    return output;
  });
  expect(await runItineraryTest(["--case", "baseline", "--live"], options)).toBe(0);
  expect(loadEnvironment).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledExactlyOnceWith(input, {
    prompt: "v1",
    onDiagnostics: expect.any(Function),
  });
  expect(JSON.parse(stdout.mock.calls[0][0])).toEqual(output);
  expect(events()).toEqual([
    expect.objectContaining({
      mode: "live",
      model: "gemini-offline-test",
      inputSize,
      providerElapsedMs: 12,
      usage: { totalTokenCount: 123 },
      outcome: "success",
    }),
  ]);
  expect(fetch).not.toHaveBeenCalled();
});

it("preserves available usage on a failed run and never substitutes the output fixture", async () => {
  generate.mockImplementation(async (_, callbacks) => {
    callbacks.onDiagnostics({ ...diagnostics(), outcome: "invalid-json" });
    throw new ItineraryGenerationError("invalid-json");
  });
  expect(await runItineraryTest(["--live"], options)).toBe(1);
  expect(stdout).not.toHaveBeenCalled();
  expect(generate).toHaveBeenCalledTimes(1);
  expect(events()[0]).toMatchObject({
    outcome: "invalid-json",
    usage: { totalTokenCount: 123 },
    providerElapsedMs: 12,
  });
});

it("validates the provider result again before exposing it as successful stdout", async () => {
  generate.mockResolvedValue({ days: [] });
  expect(await runItineraryTest(["--live"], options)).toBe(1);
  expect(stdout).not.toHaveBeenCalled();
  expect(events()[0]).toMatchObject({ outcome: "invalid-response", usage: null });
});

it("records safe outcomes for environment failures and unexpected private errors", async () => {
  const secret = "offline-secret-must-not-be-printed";
  loadEnvironment.mockImplementationOnce(() => {
    throw new Error(secret);
  });
  expect(await runItineraryTest(["--live"], options)).toBe(1);
  expect(events()[0].outcome).toBe("environment");
  expect(generate).not.toHaveBeenCalled();
  stderr.mockClear();
  generate.mockRejectedValue(new Error(secret));
  expect(await runItineraryTest(["--live"], options)).toBe(1);
  expect(events()[0].outcome).toBe("provider");
  expect(stdout).not.toHaveBeenCalled();
  expect(stderr.mock.calls.flat().join("")).not.toContain(secret);
});

it("projects callback diagnostics and rejects a credential accidentally supplied as a model ID", async () => {
  vi.stubEnv("GEMINI_API_KEY", "redaction-test");
  generate.mockImplementation(async (_, callbacks) => {
    callbacks.onDiagnostics({
      ...diagnostics(),
      model: "gemini-redaction-test",
      privateText: "private-callback-value",
      usage: { totalTokenCount: 0, privateText: "private-callback-value" },
    });
    return output;
  });
  expect(await runItineraryTest(["--live"], options)).toBe(0);
  expect(events()[0]).toMatchObject({ model: null, usage: { totalTokenCount: 0 } });
  expect(stderr.mock.calls.flat().join("")).not.toContain("redaction-test");
  expect(stderr.mock.calls.flat().join("")).not.toContain("private-callback-value");
});

it("imports the provider only for a validated explicit live path, using a mocked module", async () => {
  provider.generate.mockResolvedValue(output);
  expect(await runItineraryTest(["--live"], { ...options, generate: undefined })).toBe(0);
  expect(provider.imported).toHaveBeenCalledOnce();
  expect(provider.generate).toHaveBeenCalledOnce();
  expect(loadEnvironment).toHaveBeenCalledOnce();
  expect(JSON.parse(stdout.mock.calls[0][0])).toEqual(output);
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["v1", "v2", "v3", "v4", "v5"] as const)(
  "validates all four cases with %s offline, with one safe record per case",
  async (prompt) => {
    expect(
      await runItineraryTest(["--all", "--prompt", prompt], { ...options, generate: undefined }),
    ).toBe(0);
    expect(events().map((event) => event.caseId)).toEqual(Object.keys(itineraryExperimentCases));
    for (const event of events())
      expect(event).toMatchObject({
        mode: "offline",
        model: null,
        promptVersion: getInitialItineraryPrompt(prompt).version,
        outcome: "fixture-validated",
        usage: null,
        providerElapsedMs: null,
      });
    expect(provider.generate).not.toHaveBeenCalled();
    expect(loadEnvironment).not.toHaveBeenCalled();
    expect(stdout).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each(["v2", "v3", "v4", "v5"] as const)(
  "passes %s through the mocked live path and labels its diagnostics accurately",
  async (prompt) => {
    generate.mockImplementation(async (value, callbacks) => {
      expect(callbacks.prompt).toBe(prompt);
      callbacks.onDiagnostics({
        ...diagnostics(),
        promptVersion: getInitialItineraryPrompt(prompt).version,
        inputSize: measureInitialItineraryRequest(prepareInitialItineraryRequest(value, prompt)),
      });
      return output;
    });
    expect(
      await runItineraryTest(["--case", "baseline", "--prompt", prompt, "--live"], options),
    ).toBe(0);
    expect(generate).toHaveBeenCalledOnce();
    expect(generate.mock.calls[0][0]).toEqual(input);
    expect(events()[0]).toMatchObject({
      caseId: "baseline",
      promptVersion: getInitialItineraryPrompt(prompt).version,
      providerElapsedMs: 12,
      usage: { totalTokenCount: 123 },
      outcome: "success",
    });
    expect(events()[0].inputSize).toEqual(
      measureInitialItineraryRequest(prepareInitialItineraryRequest(input, prompt)),
    );
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each([
  ["v2", "v1"],
  ["v3", "v2"],
  ["v4", "v3"],
  ["v5", "v4"],
] as const)(
  "does not attach %s experiment usage from a stale %s diagnostic",
  async (prompt, stale) => {
    generate.mockImplementation(async (_, callbacks) => {
      callbacks.onDiagnostics({
        ...diagnostics(),
        promptVersion: getInitialItineraryPrompt(stale).version,
        inputSize: measureInitialItineraryRequest(prepareInitialItineraryRequest(input, stale)),
      });
      return output;
    });
    expect(await runItineraryTest(["--prompt", prompt, "--live"], options)).toBe(0);
    expect(events()[0]).toMatchObject({
      promptVersion: getInitialItineraryPrompt(prompt).version,
      providerElapsedMs: null,
      usage: null,
      outcome: "success",
    });
    expect(fetch).not.toHaveBeenCalled();
  },
);

it("stops an offline batch at the failing case without loading credentials", async () => {
  let reads = 0;
  expect(
    await runItineraryTest(["--all", "--prompt", "v2"], {
      ...options,
      readFixture: async () => {
        reads++;
        if (reads === 2) throw new Error("private fixture-read error");
        return JSON.stringify(baseline);
      },
    }),
  ).toBe(1);
  expect(events().map((event) => [event.caseId, event.outcome])).toEqual([
    ["baseline", "fixture-validated"],
    ["relaxed-access", "invalid-fixture"],
  ]);
  expect(reads).toBe(2);
  expect(generate).not.toHaveBeenCalled();
  expect(loadEnvironment).not.toHaveBeenCalled();
  expect(stderr.mock.calls.flat().join("")).not.toContain("private fixture-read error");
});
