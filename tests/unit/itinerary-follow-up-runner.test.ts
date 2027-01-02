import { afterEach, expect, it, vi } from "vitest";
import { runFollowUpExperiment } from "../../scripts/itinerary-follow-up-test";
import { prepareFollowUpFixture } from "../../scripts/itinerary-follow-up-fixture";
import { ItineraryFollowUpError } from "@/modules/itinerary/follow-up-provider-contract";

const provider = vi.hoisted(() => ({ imported: vi.fn(), generate: vi.fn() }));
vi.mock("@/modules/itinerary/follow-up-server", () => {
  provider.imported();
  return { generateItineraryFollowUp: provider.generate };
});
async function* messages(...values: string[]) {
  yield* values;
}
const liveEnvironment = () => {
  vi.stubEnv("GEMINI_API_KEY", "offline-runner-key");
  vi.stubEnv("GEMINI_MODEL", "gemini-offline-test");
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("validates only two sample fixtures offline without environment or network access", async () => {
  const stdout = vi.fn();
  const stderr = vi.fn();
  const loadEnvironment = vi.fn();
  const generate = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("No network in offline mode");
    }),
  );
  expect(await runFollowUpExperiment([], { stdout, stderr, loadEnvironment, generate })).toBe(0);
  expect(loadEnvironment).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(provider.imported).not.toHaveBeenCalled();
  expect(stdout).not.toHaveBeenCalled();
  const events = stderr.mock.calls.map(([value]) => JSON.parse(value));
  expect(events.map((event) => event.caseId)).toEqual(["discussion", "date-change"]);
  expect(events.every((event) => event.outcome === "fixture-validated")).toBe(true);
});

it("lets a user clarify, revise, inspect and exit through terminal mode", async () => {
  const stdout = vi.fn();
  const stderr = vi.fn();
  const revised = prepareFollowUpFixture("date-change").output;
  const generate = vi
    .fn()
    .mockResolvedValueOnce({ reply: "Keep the same dates or move the trip?", itinerary: null })
    .mockResolvedValueOnce(revised)
    .mockResolvedValueOnce({ reply: "The trip now starts on April 4.", itinerary: null });
  expect(
    await runFollowUpExperiment(["--chat", "--live", "--max-calls", "3"], {
      stdout,
      stderr,
      generate,
      loadEnvironment: liveEnvironment,
      lines: messages(
        "/help",
        "/show",
        "Split up Saturday.",
        "Move the trip one day later.",
        "/show",
        "When does it start?",
        "/exit",
        "Never send this",
      ),
    }),
  ).toBe(0);
  expect(generate).toHaveBeenCalledTimes(3);
  expect(generate.mock.calls[1][0].conversation).toEqual([
    { role: "user", text: "Split up Saturday." },
    { role: "assistant", text: "Keep the same dates or move the trip?" },
  ]);
  expect(generate.mock.calls[2][0].itinerary).toEqual(revised.itinerary);
  expect(generate.mock.calls[2][0].recommendationForm).toEqual(
    prepareFollowUpFixture("discussion").input.recommendationForm,
  );
  const display = stdout.mock.calls.flat().join("");
  expect(display).toContain("Updated itinerary:");
  expect(display).toContain("in-memory changes discarded");
  expect(display).toContain('"2027-04-05"');
});

it.each([
  ["--chat"],
  ["--chat", "--live"],
  ["--chat", "--live", "--max-calls", "0"],
  ["--chat", "--live", "--max-calls", "21"],
  ["--chat", "--live", "--max-calls", "1.5"],
  ["--live"],
  ["--case", "../../.env.local"],
  ["--max-calls", "2"],
  ["--chat", "--live", "--max-calls", "2", "--case", "discussion"],
])(
  "rejects unbounded or unsupported invocations before reading credentials (%#)",
  async (...args) => {
    const loadEnvironment = vi.fn();
    const generate = vi.fn();
    const stderr = vi.fn();
    expect(
      await runFollowUpExperiment(args as string[], { loadEnvironment, generate, stderr }),
    ).toBe(1);
    expect(loadEnvironment).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(stderr.mock.calls[0][0]).toContain('"outcome":"invalid-arguments"');
    expect(stderr.mock.calls[0][0]).not.toContain(".env.local");
  },
);

it("counts failed attempts and keeps terminal controls usable after the call limit", async () => {
  const stdout = vi.fn();
  const generate = vi.fn().mockRejectedValue(new ItineraryFollowUpError("timeout"));
  expect(
    await runFollowUpExperiment(["--chat", "--live", "--max-calls", "1"], {
      stdout,
      stderr: vi.fn(),
      loadEnvironment: liveEnvironment,
      generate,
      lines: messages(" ", "/unknown", "Explain this", "Try again", "/show", "/exit"),
    }),
  ).toBe(0);
  expect(generate).toHaveBeenCalledOnce();
  const display = stdout.mock.calls.flat().join("");
  expect(display).toContain("Previous plan and successful history preserved");
  expect(display).toContain("call-limit");
  expect(display).toContain('"2027-04-03"');
});

it("ends a session at the context bound without sending or silently trimming messages", async () => {
  const generate = vi.fn();
  const stdout = vi.fn();
  expect(
    await runFollowUpExperiment(["--chat", "--live", "--max-calls", "2"], {
      stdout,
      stderr: vi.fn(),
      generate,
      loadEnvironment: liveEnvironment,
      lines: messages("a".repeat(70_000), "Never send this"),
    }),
  ).toBe(0);
  expect(generate).not.toHaveBeenCalled();
  expect(stdout.mock.calls.flat().join("")).toContain("without dropping history");
});

it("runs one explicit live fixture and projects safe diagnostics", async () => {
  const stdout = vi.fn();
  const stderr = vi.fn();
  const fixture = prepareFollowUpFixture("discussion");
  const generate = vi.fn(async (_input, options) => {
    options.onDiagnostics({
      model: "gemini-offline-test",
      promptVersion: "itinerary-follow-up-v1",
      inputSize: { characters: 123, utf8Bytes: 123 },
      elapsedMs: 3,
      usage: { totalTokenCount: 0, privateText: "must-not-log" },
      outcome: "success",
      httpStatus: 200,
      privateText: "must-not-log",
    });
    return fixture.output;
  });
  expect(
    await runFollowUpExperiment(["--case", "discussion", "--live"], {
      stdout,
      stderr,
      generate,
      loadEnvironment: liveEnvironment,
    }),
  ).toBe(0);
  expect(generate).toHaveBeenCalledOnce();
  expect(JSON.parse(stdout.mock.calls[0][0])).toEqual(fixture.output);
  expect(stderr.mock.calls.flat().join("")).not.toContain("must-not-log");
  expect(JSON.parse(stderr.mock.calls[0][0]).usage.totalTokenCount).toBe(0);
});

it("does not display invalid live output or expose unexpected errors", async () => {
  for (const value of [{ reply: "Partial", itinerary: { days: [] } }, new Error("private-value")]) {
    const stdout = vi.fn();
    const stderr = vi.fn();
    const generate = vi.fn(async () => {
      if (value instanceof Error) throw value;
      return value;
    });
    expect(
      await runFollowUpExperiment(["--case", "discussion", "--live"], {
        stdout,
        stderr,
        generate,
        loadEnvironment: liveEnvironment,
      }),
    ).toBe(1);
    expect(stdout).not.toHaveBeenCalled();
    expect(stderr.mock.calls.flat().join("")).not.toContain("private-value");
  }
});

it("discards the session on EOF and strips terminal controls from model replies", async () => {
  const stdout = vi.fn();
  const generate = vi
    .fn()
    .mockResolvedValue({ reply: "\u001b[31mExplanation\u001b[0m", itinerary: null });
  expect(
    await runFollowUpExperiment(["--chat", "--live", "--max-calls", "1"], {
      stdout,
      stderr: vi.fn(),
      generate,
      loadEnvironment: liveEnvironment,
      lines: messages("Explain"),
    }),
  ).toBe(0);
  expect(stdout.mock.calls.flat().join("")).toContain("Assistant: Explanation");
  expect(stdout.mock.calls.flat().join("")).not.toContain("\u001b");
});
