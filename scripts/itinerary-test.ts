import { readFile } from "node:fs/promises";
import { loadEnvFile } from "node:process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { itinerarySchema } from "../src/modules/itinerary/contract";
import { INITIAL_ITINERARY_PROMPT_VERSION } from "../src/modules/itinerary/prompt";
import {
  INITIAL_ITINERARY_PROVIDER_SETTINGS,
  ItineraryGenerationError,
  itineraryProviderDiagnosticsSchema,
  safeItineraryModel,
  type ItineraryProviderDiagnostics,
} from "../src/modules/itinerary/provider-contract";
import {
  measureInitialItineraryRequest,
  prepareInitialItineraryRequest,
} from "../src/modules/itinerary/request";
import type { generateInitialItinerary } from "../src/modules/itinerary/server";
import { prepareItineraryFixture } from "./itinerary-fixture";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const fixtures = { baseline: "docs/stage-3/experiments/initial-baseline.json" } as const;
type CaseName = keyof typeof fixtures;
type RunnerFailure = "invalid-arguments" | "invalid-fixture" | "environment";
class RunnerError extends Error {
  constructor(readonly code: RunnerFailure) {
    super(code);
  }
}

const help = `Wayfarers initial-itinerary experiment

Usage:
  npm run --silent itinerary:test
  npm run --silent itinerary:test -- --case baseline
  npm run --silent itinerary:test -- --case baseline --live

Default: validate the baseline input, prepared request and output fixture offline.
Offline mode does not load .env.local, construct a Gemini client or make requests.
--live makes one real Gemini generation request; use only after explicit authorisation.
Live mode loads root .env.local and uses GEMINI_API_KEY and GEMINI_MODEL.
Only live validated itinerary JSON goes to stdout. A safe run record goes to stderr.
No repair, automatic retry, continuation, website integration or database writes.
`;

interface RunnerOptions {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  generate?: typeof generateInitialItinerary;
  loadEnvironment?: () => void;
  readFixture?: (filename: string) => Promise<string>;
}

function loadLocalEnvironment() {
  try {
    loadEnvFile(resolve(repositoryRoot, ".env.local"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new RunnerError("environment");
  }
}

/** Offline by default. Importing this runner never loads the provider or credentials. */
export async function runItineraryTest(
  args: string[],
  options: RunnerOptions = {},
): Promise<number> {
  const stdout =
    options.stdout ??
    ((text: string) => {
      process.stdout.write(text);
    });
  const stderr =
    options.stderr ??
    ((text: string) => {
      process.stderr.write(text);
    });
  const started = performance.now();
  let caseId: CaseName | null = null;
  let mode: "offline" | "live" = "offline";
  let inputSize: ItineraryProviderDiagnostics["inputSize"] = null;
  let provider: ItineraryProviderDiagnostics | null = null;
  let outcome: string = "invalid-arguments";
  let experiment = true;
  try {
    let values;
    try {
      ({ values } = parseArgs({
        args,
        options: {
          case: { type: "string" },
          live: { type: "boolean" },
          help: { type: "boolean" },
        },
        strict: true,
        allowPositionals: false,
      }));
    } catch {
      throw new RunnerError("invalid-arguments");
    }
    if (values.help) {
      experiment = false;
      stderr(help);
      return 0;
    }
    mode = values.live ? "live" : "offline";
    const name = values.case ?? "baseline";
    if (!Object.hasOwn(fixtures, name)) throw new RunnerError("invalid-arguments");
    caseId = name as CaseName;
    let prepared: ReturnType<typeof prepareItineraryFixture>;
    try {
      const text = await (options.readFixture ?? ((file) => readFile(file, "utf8")))(
        resolve(repositoryRoot, fixtures[caseId]),
      );
      prepared = prepareItineraryFixture(JSON.parse(text));
      inputSize = measureInitialItineraryRequest(prepareInitialItineraryRequest(prepared.input));
    } catch {
      throw new RunnerError("invalid-fixture");
    }
    if (mode === "offline") {
      outcome = "fixture-validated";
      return 0;
    }

    try {
      (options.loadEnvironment ?? loadLocalEnvironment)();
    } catch {
      throw new RunnerError("environment");
    }
    // Defer even the server/SDK import until a validated, explicitly live invocation.
    const generate =
      options.generate ??
      (await import("../src/modules/itinerary/server")).generateInitialItinerary;
    const output = await generate(prepared.input, {
      onDiagnostics: (diagnostics) => {
        const parsed = itineraryProviderDiagnosticsSchema.safeParse(diagnostics);
        if (parsed.success) provider = parsed.data;
      },
    });
    const validated = itinerarySchema.safeParse(output);
    if (!validated.success) throw new ItineraryGenerationError("invalid-response");
    stdout(JSON.stringify(validated.data, null, 2) + "\n");
    outcome = "success";
    return 0;
  } catch (error) {
    outcome =
      error instanceof RunnerError || error instanceof ItineraryGenerationError
        ? error.code
        : "provider";
    return 1;
  } finally {
    if (experiment) {
      // Re-project callback metadata, never arbitrary SDK errors, prompts or fixture text.
      const diagnostics = provider as ItineraryProviderDiagnostics | null;
      const model =
        mode === "live"
          ? safeItineraryModel(
              diagnostics?.model ?? process.env.GEMINI_MODEL?.trim(),
              process.env.GEMINI_API_KEY?.trim(),
            )
          : null;
      stderr(
        JSON.stringify({
          event: "itinerary-experiment",
          caseId,
          mode,
          model,
          promptVersion: INITIAL_ITINERARY_PROMPT_VERSION,
          schemaVersion: "stage-3.1",
          inputSize,
          elapsedMs: Math.max(0, Math.round(performance.now() - started)),
          providerElapsedMs: diagnostics?.elapsedMs ?? null,
          usage: diagnostics?.usage ?? null,
          httpStatus: diagnostics?.httpStatus ?? null,
          outcome,
          settings: INITIAL_ITINERARY_PROVIDER_SETTINGS,
        }) + "\n",
      );
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runItineraryTest(process.argv.slice(2));
}
