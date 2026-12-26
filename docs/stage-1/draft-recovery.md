# Draft recovery — issues #8 and #10

The survey and its sections remain in `Onboarding.tsx`. Private `drafts.ts` owns
the browser draft format, validated reads, migration, owner selection, baseline
comparison and revision-scoped storage. The #8 GET flow and the #10 recovery flow
use those same helpers. GET/POST envelopes, database tables and SQL writers are
unchanged.

## Browser format

New drafts use `recoveryDraftSchema` and version 2:

| Field | Meaning |
| --- | --- |
| `draftId` | Stable local edit lineage; never an authentication credential. |
| `revision` | Fresh UUID for each changed snapshot, including Reset. |
| `modifiedAt` | Local ISO timestamp used to select a recent matching draft. |
| `ownerId` | Verified Supabase owner UUID, or null before identity establishment. |
| `origin` | `pre-auth`, `owned` or a staged, unconfirmed `legacy` import. |
| `baseline` | Canonical `{ id, createdAt, updatedAt }` accepted from the saved response, or null when no Form was saved. |
| `profile` / `step` | Existing questionnaire answers and survey position. |
| `furthestStep` | Furthest unlocked section (0–4), retained when navigating backward. Older v2 drafts default to their stored `step`. |

An owned draft must have an owner UUID and any baseline ID must match that owner.
Legacy `profileId` and `sessionId` never establish ownership. No tokens, keys or
session credentials are copied into drafts or questionnaire JSON.

Drafts remain in localStorage. Each persisted revision has an immutable key:
`wayfarers:travel-profile:v2:<revision>`. A new snapshot is written before its
own previous snapshot is removed. Different tabs' newer revisions have different
keys, so clearing a submitted revision cannot remove their edits. Revisions from
other owners remain separate; this introduces no trip list or trip-switching UI.

## Opening, choosing and saving

1. Inspect the existing session without creating a user. For a usable session,
   shared authentication calls `auth.getUser()` to obtain a verified owner, then
   GET loads that owner's current Form through Next.js and RLS.
2. Select a matching owned draft, or a pre-auth/legacy candidate requiring explicit
   attachment when a current authenticated owner exists. Another owner's answers
   are retained locally and are never applied to the current profile.
3. Offer the existing resume/load choice when both versions exist. Unknown legacy
   ownership also requires confirmation, even with no saved Form; the alternative
   is **Start with default answers**. Matching pre-auth drafts resume normally
   without creating an identity.
4. Compare an owned draft's baseline with the retrieved `updatedAt`. If the saved
   version changed or disappeared, warn before allowing the local answers to be
   resumed. Resume acknowledges that snapshot and retains the local edits; loading
   the saved version discards only the selected local revision.
5. On first Save, establish an identity only after recorded absence, retaining
   the existing cross-tab identity lock. Verify the owner and check for a Form
   created by another tab before attaching the pre-auth draft. Persist the owned
   draft before POST, so a failed first write remains recoverable under that owner.
6. Capture the submitted revision. Confirmed Save removes only that revision and
   its known superseded local snapshot. An older response cannot erase a newer
   revision or replace newer in-memory answers. Save failures leave drafts intact.

Reset keeps the owner and baseline while creating a new local revision with
default answers and both `step` and `furthestStep` reset to 0. Saved Forms open in
review with every section unlocked. Drafts restore the current section (or the
first invalid earlier section), preserving their unlocked limit. The database
changes only on Save. An unrecoverable identity
keeps its unfinished answers; only the acknowledged **Start a new session and
save this draft** action can rebind them to a newly established owner.

The stale warning is a recovery safeguard, not server-side optimistic locking.
SQL still uses last-successful-save-wins behavior. There is no automatic merge.

## Legacy migration and unavailable storage

V1 drafts are validated with the retained `persistedDraftSchema`, clamping an
incomplete draft to its first invalid section. Their old UUIDs are ignored as
ownership evidence. Confirmation creates a v2 pre-auth or verified-owner draft.
The original v1 value is retained for recovery. A
`wayfarers:travel-profile:v1:migrated` receipt ignores only that exact original
value; a still-open old tab writing different answers will be detected again.

Malformed/schema-invalid records are kept and reported separately from storage
access failures. If storage cannot be read or written, current-visit answers
remain in memory and the UI explains that the tab must stay open. Retry uses
the in-memory draft. Unconfirmed legacy answers stay protected if the server
snapshot cannot be loaded.

Unit tests cover draft schema invariants and verified authentication. Browser
tests cover v1 migration, matching and mismatching owners, changed baselines,
Reset, failed first writes, explicit identity recovery, corrupt/blocked storage
and a delayed Save completing after another tab writes newer edits. Local
Supabase integration exercises load/choice/edit/save against the real database.
