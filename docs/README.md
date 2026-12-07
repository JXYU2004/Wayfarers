# Wayfarers documentation

Guides are grouped by topic. Start with the [project README](../README.md) to run the app, or the [file guide](architecture/file-guide.md) to understand the codebase.

## Development board

Use [Wayfarers Development](https://github.com/users/JXYU2004/projects/1) to track repository issues on the Kanban board. It is also linked from the repository's **Projects** tab. Sign in with an account that has project access.

| Status | Meaning |
| --- | --- |
| Backlog | Identified work that has not yet been prioritised. |
| Todo | Approved work ready to be started. |
| In Progress | Currently being worked on. |
| In Review | Implementation completed and awaiting review or verification. |
| Done | Work completed and verified. |

Create new issues in `JXYU2004/Wayfarers`, then select **Wayfarers Development** under the issue's **Projects** sidebar. You can also add an existing Wayfarers issue from the board's **Add item** control. Set its project **Status** to **Backlog** when its next step is unclear, and move it as work progresses. Adding an issue to the board does not replace its labels, assignees or discussion.

## Architecture

| Guide                                    | Covers                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| [File guide](architecture/file-guide.md) | Module responsibilities, application data flow, important files and where to make changes. |

## Stage 1: traveller profiles

| Guide                                                       | Covers                                                                          |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Personalisation inputs](stage-1/personalisation-inputs.md) | All 23 profile keys, field meanings, validation, defaults and storage mappings. |
| [Anonymous authentication](stage-1/anonymous-auth.md)       | Profile ownership, anonymous sessions, saving and retrieval.                    |
| [Draft recovery](stage-1/draft-recovery.md)                 | Browser drafts, saved-profile conflicts, legacy migration and recovery.         |

The [complete profile request example](stage-1/personalisation-example.json) accompanies the input reference and is checked by the validation tests.

## Stage 2: place discovery and AI

| Guide                                                                      | Covers                                                                                                                               |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [Place discovery and AI plan](stage-2/stage-2-recommendations.md)          | Eight categories and the Stage 2.1–2.6 AI integration roadmap. |
| [Live recommendations](stage-2/live-recommendations.md)                  | Saved-profile handoff, Gemini generation, owner-scoped storage, retries, limits and local verification. |
| [Gemini terminal runner](stage-2/gemini-runner.md)                         | Standalone Stage 2.2 generation, offline validation, diagnostics and request limits.                                                 |
| [Original Gemini evaluation](stage-2/gemini-evaluation.md)                 | Four owner-reported live experiments and their quality limitations.                                                                  |
| [Token optimisation evaluation](stage-2/gemini-optimisation-evaluation.md) | Separately recorded A + B experiment, verification and Stage 2.2 completion review.                                                  |

Start with the [AI integration roadmap](stage-2/stage-2-recommendations.md#ai-integration-roadmap). The [implemented Stage 2.1 contract](stage-2/stage-2-recommendations.md#using-the-implemented-contract-28) provides the fixed prompt, request preparation, response schema and worked example. [Four experiment profiles](stage-2/stage-2-recommendations.md#experiment-profiles-29) cover contrasting preferences and destinations; Stage 2.2 uses the standalone Gemini terminal runner.

## Database

Read these guides in order when following the Form persistence implementation.

| Guide                                                   | Covers                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------- |
| [Form schema](database/form-schema.md)                  | Tables, relationships, ownership, field mappings and migration rollout. |
| [Full Form saves](database/form-factories.md)           | SQL factories, atomic profile replacement and the save contract.        |
| [Application integration](database/form-integration.md) | Application-to-database mapping, verification and security checks.      |
| [Selective Form updates](database/form-components.md)   | Individual field updates, relational synchronisation and timestamps.    |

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
