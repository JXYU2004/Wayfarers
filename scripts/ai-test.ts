import { readFile } from "node:fs/promises";
import { loadEnvFile } from "node:process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { submissionSchema } from "../src/modules/travel-profile/contract";
import {
  generateRecommendations,
  RecommendationGenerationError,
} from "../src/modules/recommendations/server";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const fixtures = {
  baseline: "docs/stage-1/personalisation-example.json",
  "japan-adventure": "docs/stage-2/profiles/japan-adventure.json",
  "kyoto-relaxed": "docs/stage-2/profiles/kyoto-relaxed.json",
  singapore: "docs/stage-2/profiles/singapore.json",
} as const;
type FixtureName = keyof typeof fixtures;

const help = `Wayfarers standalone Gemini experiment

Usage:
  npm run --silent ai:test -- --profile japan-adventure
  npm run --silent ai:test -- --profile japan-adventure --live
  npm run --silent ai:test -- --all --live

Profiles: baseline, japan-adventure, kyoto-relaxed, singapore
Without --live: validate fixtures only; do not read .env.local or call Gemini.
With --live: load root .env.local, then generate sequentially using GEMINI_API_KEY and GEMINI_MODEL.
One profile prints formatted JSON. --all prints one validated JSON object per line, in the order above.
Diagnostics go to stderr. A failure stops the batch with a nonzero exit status.
`;

interface RunnerOptions {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  generate?: typeof generateRecommendations;
  loadEnvironment?: () => void;
  readFixture?: (filename: string) => Promise<string>;
}

class RunnerError extends Error {}

function loadLocalEnvironment() {
  try {
    loadEnvFile(resolve(repositoryRoot, ".env.local"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      throw new RunnerError(
        "Could not load root .env.local. Check its accessibility and syntax privately.",
      );
    // An injected server environment may supply both variables without a local file.
  }
}

export async function runAiTest(args: string[], options: RunnerOptions = {}): Promise<number> {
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
  const generate = options.generate ?? generateRecommendations;
  try {
    let values;
    try {
      ({ values } = parseArgs({
        args,
        options: {
          profile: { type: "string" },
          all: { type: "boolean" },
          live: { type: "boolean" },
          help: { type: "boolean" },
        },
        allowPositionals: false,
        strict: true,
      }));
    } catch {
      throw new RunnerError("Invalid arguments. Use --help for supported options.");
    }
    if (values.help || args.length === 0) {
      stderr(help);
      return 0;
    }
    if ((values.profile !== undefined) === Boolean(values.all))
      throw new RunnerError(
        "Choose exactly one of --profile or --all. Use --help for available profiles.",
      );
    if (values.profile !== undefined && !Object.hasOwn(fixtures, values.profile))
      throw new RunnerError(
        "Unknown profile. Choose baseline, japan-adventure, kyoto-relaxed or singapore.",
      );

    const names = values.all
      ? (Object.keys(fixtures) as FixtureName[])
      : [values.profile as FixtureName];
    const prepared = [];
    // Validate the entire selected batch before consuming any API quota.
    for (const name of names) {
      let parsed: unknown;
      try {
        const filename = resolve(repositoryRoot, fixtures[name]);
        const text = await (options.readFixture ?? ((file: string) => readFile(file, "utf8")))(
          filename,
        );
        parsed = JSON.parse(text);
      } catch {
        throw new RunnerError(
          `Fixture ${name} could not be read as JSON. No API request was made.`,
        );
      }
      const validated = submissionSchema.safeParse(parsed);
      if (!validated.success)
        throw new RunnerError(
          `Fixture ${name} failed the existing Stage 1 profile schema. No API request was made.`,
        );
      prepared.push({ name, profile: validated.data.profile });
    }
    if (!values.live) {
      stderr(
        `Validated ${prepared.length} fixture(s). No environment file was read and no API request was made. Add --live only when authorised.\n`,
      );
      return 0;
    }

    (options.loadEnvironment ?? loadLocalEnvironment)();
    for (const { name, profile } of prepared) {
      stderr(`Generating fixture: ${name}\n`);
      const recommendations = await generate(profile, {
        onDiagnostics: (diagnostics) => {
          stderr(JSON.stringify({ profile: name, ...diagnostics }) + "\n");
        },
      });
      stdout(JSON.stringify(recommendations, null, values.all ? undefined : 2) + "\n");
    }
    return 0;
  } catch (error) {
    if (error instanceof RecommendationGenerationError)
      stderr(`Generation failed (${error.code}): ${error.message}\n`);
    else if (error instanceof RunnerError) stderr(error.message + "\n");
    else
      stderr(
        "The experiment failed unexpectedly. Raw error details are withheld to protect credentials.\n",
      );
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runAiTest(process.argv.slice(2));
}
