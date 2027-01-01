<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Testing and verification

Choose checks from the changed behaviour and its dependencies, rather than the
issue number or branch name. Preserve regression coverage while avoiding repeated
full-suite runs during implementation.

- During implementation, run targeted tests for the changed behaviour and its
  immediate consumers. Add or update regression tests for behaviour changes and
  bug fixes. Test selection based on changed files is a starting point; also
  consider API contracts, SQL, configuration and shared dependencies.
- Before finishing a code issue, run lint, typecheck, all unit tests and the
  relevant browser, database and integration tests. These checks are
  `npm run lint`, `npm run typecheck` and `npm test`, plus the applicable suites.
- At stage milestones and before merging code into `main`, require full
  regression verification, including real local integration tests. Use
  `npm run verify:deployment` for unit, database, native concurrency,
  authenticated browser, responsive browser, lint, types and production-build
  checks. Run `npm run test:integration` separately with its documented local
  Supabase setup; it is not included in `verify:deployment`.
- Expand coverage earlier when changing shared authentication, ownership,
  database schemas, API contracts, dependencies, build configuration or shared
  test infrastructure. Include concurrency checks when changing locking or
  concurrent request behaviour.
- For documentation-only changes, review the diff and check formatting, links
  and any commands against the repository. Application tests are unnecessary
  unless the change also affects executable behaviour or test configuration.

### Avoid repeated work and excessive logs

- Reuse successful results while the relevant code, dependencies, configuration
  and test environment remain unchanged. Record which revision or diff was
  checked. After further changes, rerun affected checks and broaden coverage when
  the impact is uncertain. Do not rerun passed suites solely because a commit or
  push is requested.
- Save lengthy test output to an ignored local artifact or a temporary file.
  Inspect the exit status, summary and relevant failures first. Read additional
  output when needed to diagnose failures; retain full logs for investigation.
- Keep routine verification on mocks, fixtures and local services. Live Gemini
  evaluation is separate and requires explicit authorization; do not add paid
  model calls to routine test runs.
- Report the checks run, their results and any skipped or blocked verification.
  Do not describe targeted coverage as a full regression pass. Missing services
  or tools leave checks unverified; report the blocker before a merge.

This policy guides coding assistants in this repository. It does not install Git
hooks, configure GitHub Actions or enforce merge requirements. Shared enforcement
requires CI and required checks configured separately.
