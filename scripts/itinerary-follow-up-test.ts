import { loadEnvFile } from "node:process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { itineraryChatResponseSchema } from "../src/modules/itinerary/contract";
import { FOLLOW_UP_PROMPT_VERSION } from "../src/modules/itinerary/follow-up-prompt";
import {
  FOLLOW_UP_SETTINGS,
  ItineraryFollowUpError,
  followUpDiagnosticsSchema,
  type GenerateItineraryFollowUp,
} from "../src/modules/itinerary/follow-up-provider-contract";
import {
  measureFollowUpRequest,
  prepareFollowUpRequest,
} from "../src/modules/itinerary/follow-up-request";
import {
  createFollowUpSession,
  MAX_EXPERIMENT_CALLS,
} from "../src/modules/itinerary/follow-up-session";
import { safeItineraryModel } from "../src/modules/itinerary/provider-contract";
import {
  followUpCaseNames,
  prepareFollowUpFixture,
  type FollowUpCaseName,
} from "./itinerary-follow-up-fixture";

const root = fileURLToPath(new URL("../", import.meta.url));
const help = `Wayfarers experimental itinerary follow-up

Offline (default): npm run --silent itinerary:follow-up
One authorised live case: npm run --silent itinerary:follow-up -- --case discussion --live
Authorised terminal chat: npm run --silent itinerary:follow-up -- --chat --live --max-calls 5

Only two offline fixtures: discussion and date-change. Offline never loads credentials or Gemini.
Live mode uses GEMINI_API_KEY and GEMINI_MODEL from the environment or root .env.local.
Use live mode only after explicit authorisation for the case or bounded experimental session.
Chat requires a call limit from 1 to ${MAX_EXPERIMENT_CALLS}; failures count, with no automatic retries.
Commands: /show, /help, /exit. Chat and revisions exist in memory only; exit discards them.
The starting trip is a hand-authored Kyoto sample, not a user's saved trip.
Full successful conversation is sent on each turn, subject to a provisional ${FOLLOW_UP_SETTINGS.maxInputBytes}-byte request bound.
No website, database, application quota coordination or initial-generation call is involved.
`;

interface RunnerOptions {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  loadEnvironment?: () => void;
  generate?: GenerateItineraryFollowUp;
  lines?: AsyncIterable<string>;
}

function loadEnvironment() {
  try {
    loadEnvFile(resolve(root, ".env.local"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("environment");
  }
}

export async function runFollowUpExperiment(
  args: string[],
  options: RunnerOptions = {},
): Promise<number> {
  const stdout =
    options.stdout ??
    ((value: string) => {
      process.stdout.write(value);
    });
  const stderr =
    options.stderr ??
    ((value: string) => {
      process.stderr.write(value);
    });
  // Only validated low-cardinality diagnostics are logged; errors/arguments are never echoed.
  const record = (value: object) =>
    stderr(
      JSON.stringify({
        event: "itinerary-follow-up",
        promptVersion: FOLLOW_UP_PROMPT_VERSION,
        schemaVersion: "stage-3.1",
        ...value,
      }) + "\n",
    );
  let mode: "offline" | "live" | "chat" = "offline";
  let failure = "invalid-arguments";
  try {
    const { values } = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        chat: { type: "boolean" },
        live: { type: "boolean" },
        case: { type: "string" },
        "max-calls": { type: "string" },
        help: { type: "boolean" },
      },
    });
    if (values.help) {
      stderr(help);
      return 0;
    }
    let maxCalls = 0;
    if (values.chat) {
      if (!values.live || values.case || !/^[1-9]\d*$/.test(values["max-calls"] ?? ""))
        throw new Error();
      maxCalls = Number(values["max-calls"]);
      if (maxCalls > MAX_EXPERIMENT_CALLS) throw new Error();
      mode = "chat";
    } else {
      if (values["max-calls"] !== undefined) throw new Error();
      if (values.case !== undefined && !followUpCaseNames.includes(values.case as FollowUpCaseName))
        throw new Error();
      if (values.live && !values.case) throw new Error();
      mode = values.live ? "live" : "offline";
    }
    failure = "invalid-fixture";
    const cases = (values.case ? [values.case] : [...followUpCaseNames]) as FollowUpCaseName[];
    const fixtures = cases.map((caseId) => ({ caseId, ...prepareFollowUpFixture(caseId) }));
    if (mode === "offline") {
      for (const fixture of fixtures)
        record({
          mode,
          caseId: fixture.caseId,
          model: null,
          outcome: "fixture-validated",
          inputSize: measureFollowUpRequest(prepareFollowUpRequest(fixture.input)),
          usage: null,
          providerElapsedMs: null,
        });
      return 0;
    }

    failure = "environment";
    (options.loadEnvironment ?? loadEnvironment)();
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    const rawModel = process.env.GEMINI_MODEL?.trim();
    const model = safeItineraryModel(rawModel, apiKey);
    if (!apiKey) throw new ItineraryFollowUpError("missing-api-key");
    if (!rawModel) throw new ItineraryFollowUpError("missing-model");
    if (!model) throw new ItineraryFollowUpError("invalid-model");
    failure = "provider";
    // Never import the SDK/provider until a validated explicit live invocation.
    const generate =
      options.generate ??
      (await import("../src/modules/itinerary/follow-up-server")).generateItineraryFollowUp;
    const first = fixtures[0];
    let turn = 0;
    const trackedGenerate: GenerateItineraryFollowUp = (input, callbacks) => {
      turn++;
      return generate(input, callbacks);
    };
    const observe = (diagnostics: unknown) => {
      const parsed = followUpDiagnosticsSchema.safeParse(diagnostics);
      if (parsed.success)
        record({
          mode,
          caseId: mode === "live" ? first.caseId : null,
          turn,
          ...parsed.data,
          model: safeItineraryModel(parsed.data.model, apiKey),
          settings: FOLLOW_UP_SETTINGS,
        });
    };
    if (mode === "live") {
      const response = await trackedGenerate(first.input, { onDiagnostics: observe });
      const validated = itineraryChatResponseSchema.safeParse(response);
      if (!validated.success) throw new ItineraryFollowUpError("invalid-response");
      stdout(JSON.stringify(validated.data, null, 2) + "\n");
      return 0;
    }

    const session = createFollowUpSession(
      {
        recommendationForm: first.input.recommendationForm!,
        selectedPlaces: first.input.selectedPlaces!,
        itinerary: first.input.itinerary!,
      },
      { maxCalls, generate: trackedGenerate, onDiagnostics: observe },
    );
    stdout(
      `Experimental chat — hand-authored Kyoto sample, 3–4 April 2027.\nModel: ${model}; maximum ${maxCalls} attempts (failures count).\nDeadline: ${FOLLOW_UP_SETTINGS.timeoutMs / 1000}s; output ceiling: ${FOLLOW_UP_SETTINGS.maxOutputTokens} tokens; request bound: ${FOLLOW_UP_SETTINGS.maxInputBytes} UTF-8 bytes.\nFull successful history is sent each turn. Session is not saved.\n/show = current plan; /help = controls; /exit = discard session.\n`,
    );
    const terminal = options.lines
      ? null
      : createInterface({
          input: process.stdin,
          output: process.stdout,
          terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
          crlfDelay: Infinity,
        });
    const lines = options.lines ?? terminal!;
    const prompt = () => {
      const text = `You (${session.snapshot().remainingCalls} calls left)> `;
      if (terminal) {
        terminal.setPrompt(text);
        terminal.prompt();
      } else stdout(text);
    };
    prompt();
    try {
      for await (const line of lines) {
        const message = line.trim();
        if (message === "/exit") break;
        if (message === "/show")
          stdout(JSON.stringify(session.snapshot().itinerary, null, 2) + "\n");
        else if (message === "/help")
          stdout(
            "/show: view plan; /exit: discard session; otherwise type a trip question or change request. Each nonblank message can make one paid call.\n",
          );
        else if (message.startsWith("/")) stdout("Unknown command. Use /help.\n");
        else if (message && session.snapshot().remainingCalls === 0)
          stdout("Message not sent (call-limit). Use /show or /exit.\n");
        else if (message) {
          stdout("Waiting for Gemini…\n");
          const result = await session.submit(message);
          if (result.kind === "response") {
            stdout(`Assistant: ${stripVTControlCharacters(result.response.reply)}\n`);
            if (result.response.itinerary)
              stdout(
                "Updated itinerary:\n" + JSON.stringify(result.response.itinerary, null, 2) + "\n",
              );
          } else if (result.kind === "failed") {
            stdout(
              `Request failed (${result.code}). Previous plan and successful history preserved. No automatic retry.\n`,
            );
            if (result.code === "context-limit") {
              stdout("Context bound reached; ending experiment without dropping history.\n");
              break;
            }
          } else stdout(`Message not sent (${result.reason}).\n`);
        }
        prompt();
      }
    } finally {
      session.close();
      terminal?.close();
    }
    stdout("\nExperimental session ended; in-memory changes discarded.\n");
    return 0;
  } catch (error) {
    record({ mode, outcome: error instanceof ItineraryFollowUpError ? error.code : failure });
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runFollowUpExperiment(process.argv.slice(2));
}
