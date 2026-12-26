import { z } from "zod";
import { persistedDraftSchema, recoveryDraftSchema, stepSchemas } from "./contract";
import type { SavedProfile, TravelProfile } from "./contract";

export type Draft = z.infer<typeof recoveryDraftSchema>;
export type ProfileReference = NonNullable<Draft["baseline"]>;
export interface StoredDraft {
  draft: Draft;
  key: string;
  raw: string;
}

const LEGACY_KEY = "wayfarers:travel-profile:v1";
const LEGACY_RECEIPT = "wayfarers:travel-profile:v1:migrated";
const PREFIX = "wayfarers:travel-profile:v2:";

export function profileReference(profile: SavedProfile | null): ProfileReference | null {
  if (!profile) return null;
  const { id, createdAt, updatedAt } = profile;
  return { id, createdAt, updatedAt };
}

export function draftStep(profile: TravelProfile, step: number) {
  const invalid = stepSchemas.findIndex((schema) => !schema.safeParse(profile).success);
  return invalid < 0 ? step : Math.min(step, invalid);
}

export function makeDraft(
  profile: TravelProfile,
  step: number,
  ownerId: string | null,
  baseline: ProfileReference | null,
  previous?: Draft | null,
  furthestStep = step,
): Draft {
  return {
    version: 2,
    draftId: previous?.draftId ?? crypto.randomUUID(),
    revision: crypto.randomUUID(),
    modifiedAt: new Date().toISOString(),
    ownerId,
    origin: ownerId ? "owned" : "pre-auth",
    baseline,
    profile: structuredClone(profile),
    step,
    furthestStep,
  };
}

// Immutable revision keys make deleting a submitted revision safe even without
// Web Locks: another tab's newer revision always has a different key.
export function storeDraft(draft: Draft, previous: StoredDraft | null): StoredDraft {
  const entry = draftEntry(draft);
  localStorage.setItem(entry.key, entry.raw);
  if (previous && previous.key !== entry.key) discardDraft(previous);
  return entry;
}

export function draftEntry(draft: Draft): StoredDraft {
  return {
    draft,
    key: PREFIX + draft.revision,
    raw: JSON.stringify(recoveryDraftSchema.parse(draft)),
  };
}

export function discardDraft(entry: StoredDraft) {
  if (entry.key === LEGACY_KEY) {
    // Preserve the original for migration/recovery. A receipt ignores only this
    // exact legacy value; a still-open old tab can write a newer value safely.
    localStorage.setItem(LEGACY_RECEIPT, entry.raw);
  } else {
    localStorage.removeItem(entry.key);
  }
}

export function readDrafts(): { entries: StoredDraft[]; corrupt: boolean } {
  const entries: StoredDraft[] = [];
  let corrupt = false;
  const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
  for (const key of keys) {
    if (!key || (!key.startsWith(PREFIX) && key !== LEGACY_KEY)) continue;
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      if (key === LEGACY_KEY) {
        if (localStorage.getItem(LEGACY_RECEIPT) === raw) continue;
        const old = persistedDraftSchema.parse(JSON.parse(raw));
        entries.push({
          key,
          raw,
          draft: {
            ...makeDraft(old.profile, draftStep(old.profile, old.step), null, null),
            origin: "legacy",
          },
        });
      } else {
        const draft = recoveryDraftSchema.parse(JSON.parse(raw));
        if (key !== PREFIX + draft.revision) throw new Error("Invalid draft key");
        entries.push({ key, raw, draft });
      }
    } catch {
      corrupt = true;
    }
  }
  entries.sort(
    (a, b) =>
      b.draft.modifiedAt.localeCompare(a.draft.modifiedAt) ||
      b.draft.revision.localeCompare(a.draft.revision),
  );
  return { entries, corrupt };
}

export function matchingDraft(entries: StoredDraft[], ownerId: string | null, lost: boolean) {
  return (
    entries.find(({ draft }) => draft.ownerId === ownerId && draft.origin !== "legacy") ??
    entries.find(({ draft }) => draft.ownerId === null) ??
    (lost ? entries[0] : undefined) ??
    null
  );
}

export function baselineChanged(draft: Draft, saved: SavedProfile | null): boolean {
  if (draft.origin !== "owned") return false;
  return draft.baseline?.updatedAt !== saved?.updatedAt;
}

export interface DraftContext {
  ownerId: string | null;
  baseline: ProfileReference | null;
  active: Draft | null;
  stored: StoredDraft | null;
  snapshotLoaded: boolean;
}

export function draftContext(): DraftContext {
  return { ownerId: null, baseline: null, active: null, stored: null, snapshotLoaded: false };
}

export function prepareDraft(
  context: DraftContext,
  profile: TravelProfile,
  step: number,
  furthestStep: number,
): Draft {
  const old = context.active;
  if (
    old &&
    old.origin !== "legacy" &&
    old.ownerId === context.ownerId &&
    old.step === step &&
    old.furthestStep === furthestStep &&
    JSON.stringify(old.profile) === JSON.stringify(profile) &&
    JSON.stringify(old.baseline) === JSON.stringify(context.baseline)
  )
    return old;
  return makeDraft(profile, step, context.ownerId, context.baseline, old, furthestStep);
}
