# Anonymous profile saving

Issue #7 establishes authenticated ownership without signup. The single-profile follow-up adds one Save operation that creates or updates one profile per owner. The survey and local drafts still work before authentication. Before the first save, the browser establishes a Supabase anonymous user or reuses the existing session. The API verifies the cookie JWT and derives user_id from its subject. No submitted owner or legacy browser session ID is trusted.

The application remains a modular monolith. HTTP adapters call the travel-profile server interface, which validates inputs, verifies identity and coordinates private profile storage. Shared Supabase infrastructure owns clients and cookie/session behavior. Normal profile operations use a publishable-key client and the user's token, so database RLS applies. Secret/service-role keys are not needed.

## Configure and deploy

1. Enable anonymous sign-ins in your Supabase project's Authentication settings. Obtain its project URL and publishable key from project settings.
2. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, as shown in .env.example. This implementation expects a current sb_publishable_ key. These public variables must be set before building Next.js and when running the application; rebuild when changing them. Never expose a secret/service-role key.
3. Apply unapplied migrations in order: create-table, ownership, then `20261203010000_single_owned_profile.sql`. Never rerun an already applied migration. The singleton migration reports owners with multiple profiles and stops without choosing or deleting data; resolve duplicates explicitly before retrying it.
4. Coordinate release with a write maintenance window. The new constraint intentionally rejects ownerless inserts from old application versions, including privileged writers. Apply unapplied migrations, deploy the new application and verify first/repeated saves before reopening writes. Older create-only writers are incompatible with the one-profile constraint. Rolling application code back to the old writer requires coordinated database compatibility work; do not disable RLS to work around it.
5. Save a survey and check that the returned profile ID exists with a user_id matching the anonymous Supabase user. Edit an answer and save again. Confirm there is still one owned row, with the same ID/creation time and changed answers/update time. In a separate browser, confirm the first owner's rows cannot be read using that browser's authenticated token.

The application does not automatically apply migrations or change hosted Supabase settings. The survey now stays editable after saving. Loading its database state on return (#8) and owner-aware draft recovery (#10) remain follow-ups. CAPTCHA, deployment throttling and retention policy are tracked in #11 and remain prerequisites for a public launch.

## Database behavior and legacy rows

The new migration adds user_id referencing auth.users, an index and updated_at with a database trigger. It makes the legacy session_id nullable; new application requests omit that field. A NOT VALID non-null owner check preserves existing ownerless rows while enforcing ownership on all new or changed rows. The singleton follow-up adds unique user_id, owner-only answer updates and an identity guard. Existing ID, user_id and created_at cannot be changed, including through direct database updates. Its SECURITY INVOKER save function derives auth.uid() and performs one INSERT ON CONFLICT(user_id) DO UPDATE with an explicit answer-only update list.

Existing rows with no verified owner remain invisible to user-scoped queries. The legacy session IDs cannot establish ownership and are never used to claim those rows. Archive/delete legacy data only under a separately agreed policy. Once all remaining rows have verified owners, validate the check constraint and optionally make user_id NOT NULL in a later migration.

The user foreign key has no automatic cascade deletion. Cleanup must explicitly handle owned profiles before deleting users. This preserves the retention decision for #11.

RLS protects ownership even for direct Data API clients. It does not require traffic to pass through Next.js or reproduce every Zod validation rule. Existing SQL answer constraints still apply; non-bypassable additional validation/quotas are part of the public-launch review in #11.

## Sessions, drafts and retries

Authentication tokens are persisted in cookies through @supabase/ssr. Proxy refresh copies updated cookies to the downstream request and browser response and preserves cache prevention headers. The API independently verifies claims and its responses are no-store. The home page already uses dynamic rendering.

Initialization is deduplicated within a tab and serialized across tabs when Web Locks are available. A non-secret cookie/localStorage marker remembers that a previous identity existed. Without Web Locks, each tab still deduplicates its own requests, but simultaneous first saves from separate tabs are not serialized. Avoid intentionally starting simultaneous first saves on browsers without that capability.

A network or refresh error retains the draft and offers retry. A missing/unrecoverable previous session requires the explicit **Start a new session and save this draft** action; it creates a new profile reference and does not restore access to earlier profiles. If all site data is cleared, neither credentials nor the marker remain and the browser is treated as a fresh visitor. Clearing site data, signing out or losing the session loses access; saved profiles do not automatically appear on another device.

Local survey drafts retain the existing v1 format for compatibility, including a legacy sessionId used only for draft grouping. That ID is not submitted to profile storage. Per-owner edit draft recovery is follow-up issue #10. Legacy draft IDs are retained for compatibility and never submitted as row selectors. Edits keep the canonical saved reference; Reset answers changes only the form/draft until the next successful Save.

POST /api/trips accepts `{ profile: TravelProfile }`. HTTP 200 returns `{ profile: { id, createdAt, updatedAt, answers } }`, containing the canonical saved data. Changed answers update the same owner row rather than returning the former creation conflict.

If a save response is lost, retrying saves under the same owner and never creates a second profile. Concurrent writes use last-successful-save-wins: a delayed retry of older answers can overwrite newer answers. Server-side stale-write protection is not implemented. Future draft recovery can warn about a changed baseline before submitting restored edits.

## Verification

Run the ordinary checks and the dedicated authentication suite:

```sh
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run test:auth
npm run build
```

Run the browser suites sequentially: each owns its Next.js server and build directory. The survey suite is unconfigured; the authentication suite uses the real browser/server Supabase SDK, cookies and RSA-signed JWT verification against a local protocol fixture. It never uses hosted credentials. Its mock storage is not proof of database RLS.

Run SQL ownership checks separately as an administrator against a disposable migrated Supabase database:

```sh
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/trip_profiles_ownership.sql
```

The SQL tests temporarily create legacy rows and test owner/stranger/unauthenticated access under their database roles, denied ownership transfer, required new ownership and timestamp maintenance. All fixtures and temporary schema changes roll back. Do not run them against production.

During implementation, the migrations and these assertions were also checked against an isolated PostgreSQL 18 instance with minimal Supabase-compatible auth roles and auth.uid(). This exercises PostgreSQL's real constraints/RLS; it is not a hosted Supabase integration test. A live Supabase project and its configuration must still be verified using the deployment steps above.

Official references: [Supabase Next.js integration](https://supabase.com/docs/guides/auth/server-side/creating-a-client?framework=nextjs), [anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous), and [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).
