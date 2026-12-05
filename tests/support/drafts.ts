import type { Page } from "@playwright/test";
import { unfinishedDraft } from "../fixtures";

export const DRAFT_PREFIX = "wayfarers:travel-profile:v2:";
export async function storedDrafts(page: Page): Promise<ReturnType<typeof unfinishedDraft>[]> {
  return page.evaluate(
    (prefix) =>
      Object.keys(localStorage)
        .filter((key) => key.startsWith(prefix))
        .map((key) => JSON.parse(localStorage.getItem(key)!))
        .sort(
          (a, b) =>
            b.modifiedAt.localeCompare(a.modifiedAt) || b.revision.localeCompare(a.revision),
        ),
    DRAFT_PREFIX,
  );
}
export async function latestDraft(page: Page) {
  return (await storedDrafts(page))[0] ?? null;
}
export async function seedDraft(page: Page, draft: ReturnType<typeof unfinishedDraft>) {
  await page.evaluate(
    ({ prefix, draft }) => localStorage.setItem(prefix + draft.revision, JSON.stringify(draft)),
    { prefix: DRAFT_PREFIX, draft },
  );
}
