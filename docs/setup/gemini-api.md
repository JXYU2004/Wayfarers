# Gemini API configuration

**Current status:** The provider and terminal runner described in
[the runner guide](../stage-2/gemini-runner.md) are now implemented. The
[original evaluation](../stage-2/gemini-evaluation.md) records four successful
owner-reported runs with `gemini-3.5-flash-lite`; the
[optimisation evaluation](../stage-2/gemini-optimisation-evaluation.md) records
the separately authorised A + B comparison. The Step 1 text below is retained
as the configuration-preparation record. Its references to future implementation
and unconfirmed access describe that earlier step, not the current integration.
New contributors must still confirm their own project's model access and quota.

This guide covers **Stage 2.2, Step 1: configuration and experiment settings**.
The [Stage 2 roadmap](../stage-2/stage-2-recommendations.md#stage-22-build-the-standalone-ai-experiment)
remains the source of truth. Preparing environment variables does not enable AI
generation or complete Stage 2.2. The SDK, provider integration, terminal runner
and live tests are not implemented by this step.

The existing Stage 2.1 prompt, request preparation, response schema, worked
example and four fictional profile fixtures remain unchanged.

## Environment variables

| Variable         | Purpose                                                                                                                                            |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GEMINI_API_KEY` | Private credential for the intended Google AI Studio / Gemini Developer API project. Future server-side code will use it to authenticate requests. |
| `GEMINI_MODEL`   | Exact API model identifier selected for that project. This is application configuration that future integration code must explicitly read.         |

The tracked `.env.example` contains blank placeholders for both variables. Keep
them blank in that file. Actual credentials belong only in private local or
hosting configuration.

`gemini-3.5-flash-lite` is a **provisional candidate**, not a confirmed model for
this project's account. Review the [model documentation](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)
and the project's model and quota information in AI Studio. Leave `GEMINI_MODEL`
blank until the intended API model identifier and project availability are
confirmed. A later authorised live test must still confirm access and compatibility.

## Create or access an API key

If you already created a key in the default Gemini project, reuse that key for
local setup; this guide does not require another key or project.

For someone setting up access for the first time:

1. Sign in to [Google AI Studio](https://aistudio.google.com/) with the intended
   Google account and accept the applicable terms.
2. Open the [API keys page](https://aistudio.google.com/apikey).
3. Select the intended Cloud project, including the default Gemini project when
   appropriate, and create an API key. If using an existing project that is not
   listed, import it through AI Studio's Projects view first.
4. Confirm that the key is associated with the intended project and restricted
   to the Gemini API. Follow Google's current [API key guidance](https://aistudio.google.com/docs/api-key).
5. Copy the value privately into your editor for the next section. Do not paste
   it into Codex chat, source files, issues, screenshots, logs or shell commands.

The project determines quota and billing. Creating a key does not confirm model
availability or sufficient free-tier capacity. Inspect the project's actual
[rate limits in AI Studio](https://aistudio.google.com/rate-limit) before live
testing; see Google's [rate-limit documentation](https://aistudio.google.com/docs/rate-limits).
Do not enable paid billing just to complete this configuration-preparation step.

## Enter local configuration privately

From the repository root (the directory containing `package.json`), create
`.env.local` yourself using your editor. If it already exists, preserve its existing
Supabase and other configuration; do not overwrite it with `.env.example`.

Add these names, then enter the actual key privately after the first `=`:

```dotenv
GEMINI_API_KEY=
GEMINI_MODEL=
```

The blank example above contains no credential. Fill `GEMINI_MODEL` only after
confirming the intended model for the project. The candidate name in this guide
is not a hard-coded application default.

Keep `.env.local` beside `package.json`, not inside `src/`. Restart a running
development server after changing its environment. A future standalone runner
will need to load this file explicitly; it does not inherit Next.js's file
loading merely because it is launched from this repository.

### Keep the key private

- `.gitignore` already ignores `.env*` and permits only `.env.example`. Never
  commit or force-add `.env.local`; committing a key exposes it to repository
  history and anyone with repository access.
- Never give the key a `NEXT_PUBLIC_` prefix. Next.js makes public-prefixed
  configuration available to browser code. Future Gemini access must stay in
  server-only code, without passing the credential to client components or
  browser storage.
- Git ignore rules prevent normal tracking; they do not prevent local tools or
  agents from reading a file. Enter the key yourself and restrict any requested
  configuration checks to presence-only output.
- Do not print environment files or entire process environments. If a key is
  exposed, follow Google's key-rotation guidance before further use.

## Check configuration without displaying values

After creating `.env.local`, run this from the repository root using the
project's recommended Node.js 24 runtime:

```powershell
node --env-file=.env.local -e "for (const name of ['GEMINI_API_KEY', 'GEMINI_MODEL']) { console.log(name + ': ' + (process.env[name]?.trim() ? 'configured' : 'not configured')); }"
```

This command makes no API request and prints only variable names and whether
their effective values are nonempty. It does not print the values. An inherited
process variable takes precedence over the same name in the file. The check
does not validate the key, model access, billing, quota or structured-output
compatibility. `GEMINI_MODEL: not configured` is expected while model selection
is awaiting confirmation.

Check Git handling without displaying file contents:

```powershell
git check-ignore -v -- .env.local
git ls-files -- .env.local
```

The first command should identify the `.env*` ignore rule. The second should
print nothing, confirming that `.env.local` is not tracked.

## Provisional experiment settings

These are proposed starting settings from the readiness audit. **They are
documentation only and are not implemented defaults.** Model availability,
project quota, SDK compatibility and actual generation behaviour remain to be
confirmed before accepting the live experiment.

| Setting                      | Proposed value                                            |
| ---------------------------- | --------------------------------------------------------- |
| Provider                     | Gemini Developer API                                      |
| SDK                          | `@google/genai`; not installed by this step               |
| Initial model candidate      | `gemini-3.5-flash-lite`; project availability unconfirmed |
| Generation mode              | Non-streaming                                             |
| Candidates                   | One                                                       |
| Output format                | JSON matching the existing Stage 2.1 response contract    |
| Initial timeout              | 60 seconds                                                |
| Initial output token ceiling | 8,192                                                     |
| Automatic retries            | Disabled                                                  |
| Automatic continuation       | Disabled                                                  |
| Test profiles                | Existing four fictional fixtures listed below             |

Use the unchanged fixed instructions with these existing fixtures:

- [Baseline Kyoto + Osaka](../stage-1/personalisation-example.json).
- [Adventure Kyoto + Osaka](../stage-2/profiles/japan-adventure.json).
- [Relaxed Kyoto](../stage-2/profiles/kyoto-relaxed.json).
- [Singapore](../stage-2/profiles/singapore.json).

The token ceiling does not establish a recommendation count. Keep the existing
Stage 2.1 count, empty-category and overlap policies. Later implementation must
set retry and continuation behaviour explicitly rather than assume SDK defaults.

Use fictional data for the initial experiment and review Google's
[unpaid-service data-use terms](https://aistudio.google.com/docs/terms#unpaid-services)
before sending any real traveller information. This step makes no Gemini API
requests and does not install `@google/genai` or `tsx`, add a terminal runner,
change the Stage 2.1 contract, or connect the dashboard or database.

## Future Vercel configuration

Local `.env.local` does not configure a hosted deployment. When deployment is
separately authorised, an authorised project member must add `GEMINI_API_KEY`
and the confirmed `GEMINI_MODEL` to the existing Vercel project's environment
configuration. Store the key as a **Secret** and the model as configuration.
Select the intended Development, Preview and Production scopes deliberately;
prefer separate development and production credentials.

Create a new deployment after changing hosted variables. Do not upload or commit
the local environment file. See Vercel's [environment-variable guide](https://vercel.com/docs/environment-variables)
and [Secret-variable guidance](https://vercel.com/docs/environment-variables/sensitive-environment-variables).
No Vercel settings or deployments are changed in this step.

## Before Step 2

Review these configuration and documentation changes before authorising Step 2
dependency installation and further implementation. Model availability, actual
account quota and compatibility remain open checks for the later live experiment.
A presence-only check is not a connectivity test; live Gemini requests require
separate approval and the later integration work.
