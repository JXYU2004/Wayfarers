import { beforeEach, expect, it, vi } from "vitest";
import example from "../../docs/stage-2/recommendation-example.json";
import { runAiTest } from "../../scripts/ai-test";

vi.mock("@/modules/recommendations/server", () => ({
  generateRecommendations: vi.fn(() => {
    throw new Error("Real generation must not run in runner tests");
  }),
  RecommendationGenerationError: class extends Error {},
}));

const stdout = vi.fn();
const stderr = vi.fn();
const generate = vi.fn();
const loadEnvironment = vi.fn();
const options = { stdout, stderr, generate, loadEnvironment };

beforeEach(() => {
  vi.resetAllMocks();
  generate.mockResolvedValue(example);
});

it("shows help without reading environment or generating", async () => {
  expect(await runAiTest(["--help"], options)).toBe(0);
  expect(stderr).toHaveBeenCalled();
  expect(stdout).not.toHaveBeenCalled();
  expect(loadEnvironment).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

it("validates all four real fixtures offline without reading environment", async () => {
  expect(await runAiTest(["--all"], options)).toBe(0);
  expect(stderr.mock.calls[0][0]).toContain("Validated 4 fixture(s)");
  expect(loadEnvironment).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
  expect(stdout).not.toHaveBeenCalled();
});

it.each(
  [
    ["--live"],
    ["--profile", "singapore", "--all", "--live"],
    ["--profile", "not-a-profile", "--live"],
    ["--profile", "../../.env.local", "--live"],
    ["--unknown-secret-argument"],
  ].map((args) => ({ args })),
)(
  "rejects invalid arguments without reading credentials or echoing arguments: $args",
  async ({ args }) => {
    expect(await runAiTest(args, options)).toBe(1);
    expect(loadEnvironment).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(stdout).not.toHaveBeenCalled();
    expect(stderr.mock.calls.flat().join("")).not.toContain("unknown-secret-argument");
  },
);

it.each(["not JSON", '{"profile":{}}'])(
  "rejects invalid fixture data before loading credentials",
  async (text) => {
    expect(
      await runAiTest(["--profile", "singapore", "--live"], {
        ...options,
        readFixture: async () => text,
      }),
    ).toBe(1);
    expect(generate).not.toHaveBeenCalled();
    expect(loadEnvironment).not.toHaveBeenCalled();
  },
);

it("runs one selected fixture only with explicit live opt-in and separates diagnostics", async () => {
  generate.mockImplementation(async (_, callbacks) => {
    callbacks.onDiagnostics({
      model: "gemini-offline-test",
      elapsedMs: 10,
      outcome: "success",
      usage: { totalTokenCount: 20 },
    });
    return example;
  });
  expect(await runAiTest(["--profile", "japan-adventure", "--live"], options)).toBe(0);
  expect(loadEnvironment).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate.mock.calls[0][0].pace).toBe("packed");
  expect(JSON.parse(stdout.mock.calls[0][0])).toEqual(example);
  expect(stderr.mock.calls.flat().join("")).toContain('"elapsedMs":10');
  expect(stderr.mock.calls.flat().join("")).toContain('"model":"gemini-offline-test"');
});

it("runs all fixtures sequentially and prints schema-shaped JSON Lines", async () => {
  let active = 0;
  let peak = 0;
  generate.mockImplementation(async () => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    return example;
  });
  expect(await runAiTest(["--all", "--live"], options)).toBe(0);
  expect(peak).toBe(1);
  expect(generate).toHaveBeenCalledTimes(4);
  expect(generate.mock.calls.map(([profile]) => profile.destinations)).toEqual([
    ["Kyoto, Japan", "Osaka, Japan"],
    ["Kyoto, Japan", "Osaka, Japan"],
    ["Kyoto, Japan"],
    ["Singapore"],
  ]);
  const lines = stdout.mock.calls
    .map(([text]) => text)
    .join("")
    .trim()
    .split("\n");
  expect(lines).toHaveLength(4);
  expect(lines.map((line) => JSON.parse(line))).toEqual([example, example, example, example]);
});

it("stops the batch on failure and withholds unknown raw errors", async () => {
  const fakeSecret = "offline-runner-secret-must-not-be-printed";
  generate.mockRejectedValue(new Error(fakeSecret));
  expect(await runAiTest(["--all", "--live"], options)).toBe(1);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(stdout).not.toHaveBeenCalled();
  expect(stderr.mock.calls.flat().join("")).not.toContain(fakeSecret);
});
