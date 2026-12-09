# Wayfarers documentation

Guides are grouped by topic. Start with the [project README](../README.md) to run the app, or the [file guide](architecture/file-guide.md) to understand the codebase.

## Architecture

| Guide                                    | Covers                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| [File guide](architecture/file-guide.md) | Module responsibilities, application data flow, important files and where to make changes. |

## Stage 1: traveller profiles

| Guide                                                       | Covers                                                                          |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Personalisation inputs](stage-1/personalisation-inputs.md) | All 24 profile keys, field meanings, validation, defaults and storage mappings. |
| [Anonymous authentication](stage-1/anonymous-auth.md)       | Profile ownership, anonymous sessions, saving and retrieval.                    |
| [Draft recovery](stage-1/draft-recovery.md)                 | Browser drafts, saved-profile conflicts, legacy migration and recovery.         |

The [complete profile request example](stage-1/personalisation-example.json) accompanies the input reference and is checked by the validation tests.

## Stage 2: place discovery and AI

| Guide                                                                      | Covers                                                                                                                                        |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| [Place discovery and AI plan](stage-2/stage-2-recommendations.md)          | Current dashboard and Stage 2.1–2.6 roadmap, including three-set LRU storage, snapshot comparison, quota enforcement and browser dirty state. |
| [Gemini terminal runner](stage-2/gemini-runner.md)                         | Standalone Stage 2.2 generation, offline validation, diagnostics and request limits.                                                          |
| [AI token quota table](stage-2/token-allowance.md)                         | Quota schema, defaults and permissions; runtime enforcement is deferred to Stage 2.5.                                                         |
| [Original Gemini evaluation](stage-2/gemini-evaluation.md)                 | Four owner-reported live experiments and their quality limitations.                                                                           |
| [Token optimisation evaluation](stage-2/gemini-optimisation-evaluation.md) | Separately recorded A + B experiment, verification and Stage 2.2 completion review.                                                           |

Start with the [AI integration roadmap](stage-2/stage-2-recommendations.md#ai-integration-roadmap). The [implemented Stage 2.1 contract](stage-2/stage-2-recommendations.md#using-the-implemented-contract-28) provides the fixed prompt, request preparation, response schema and worked example. [Four experiment profiles](stage-2/stage-2-recommendations.md#experiment-profiles-29) cover contrasting preferences and destinations; Stage 2.2 uses the standalone Gemini terminal runner.

## Database

Read these guides in order when following the Form persistence implementation.

| Guide                                                   | Covers                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------- |
| [Form schema](database/form-schema.md)                  | Tables, relationships, ownership, field mappings and migration rollout. |
| [Full Form saves](database/form-factories.md)           | SQL factories, atomic profile replacement and the save contract.        |
| [Application integration](database/form-integration.md) | Application-to-database mapping, verification and security checks.      |
| [Selective Form updates](database/form-components.md)   | Individual field updates, relational synchronisation and timestamps.    |

[Country catalogue and trip names](database/countries.md) documents the country migration, required trip name and optional startup seeding.

## Setup and deployment

| Guide                                                          | Covers                                                                                                                |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [Local Supabase](setup/local-supabase.md)                      | Local services, integration testing and stopping/resuming the stack.                                                  |
| [Hosted Supabase](setup/hosted-supabase.md)                    | Hosted project setup, migrations, credentials and deployment configuration.                                           |
| [Gemini API](setup/gemini-api.md)                              | Private local configuration, API key protection and hosting configuration guidance.                                   |
| [Vercel readiness audit](setup/vercel-deployment-readiness.md) | Recorded Stage 2 deployment checks and release steps; a historical audit rather than a fresh deployment verification. |

## Operations

| Guide                                                                | Covers                                                                             |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [Save limits and profile retention](operations/profile-retention.md) | Rate limiting, activity tracking, anonymous-profile expiry and cleanup scheduling. |
