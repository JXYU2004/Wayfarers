# Fresh recommendation generation

Decision: 13 December 2026.

New AI generation will use the complete validated current form, the existing
recommendation prompt and the existing response schema. It will return complete
recommendation JSON with the existing four-field place objects. Previous
recommendations and comparison snapshots will not be supplied to Gemini.

Use the existing `generateRecommendations(profile)` provider. The experimental
context-assisted Gemini provider helper, runners, fixtures, tests and experiment
report have been rolled back. The committed #46 preparation helpers remain.
Historical-context requirements in the roadmap are superseded
by this decision for the current generation path.

## Legacy code retained for future improvements

- **Comparator:** keep `src/modules/recommendations/comparison.ts` unchanged,
  together with its existing tests. It is retained as legacy code for future
  improvements and will not select context for the current generation path.
- **Database snapshot insertion:** keep `public.save_recommendation()` in
  `supabase/migrations/20261209010000_recommendation_storage.sql` unchanged.
  Saving a completed recommendation must continue populating the existing date,
  destination and eight-interest snapshot columns from its current inputs.
  These snapshot fields and their insertion logic are retained as legacy
  infrastructure for future improvements; they are not removed or left empty.
- **Historical preparation:** the committed #46 preparation, comparison and
  reconstruction interfaces remain available as legacy code. The fresh generation
  coordinator will not invoke historical-context preparation.

Newest-result reads (#44), current-request resolution (#45) and request-checked
Form loading remain active building blocks. Reuse
`loadTravelProfileForPreparation(requestId)` to obtain the complete current form
for the resolved request; its consistency check does not depend on historical
context. The historical coordinator, context loader, comparator and context-only
reconstruction RPC will not be called by the fresh generation path. Existing
legacy tests remain; only tests created for the rolled-back experiments were removed.

## Remaining Stage 2.5.3 work

Saved-change resolution, profile/request consistency checks, full input-token
budgeting, atomic admission and reservations, the 4,096-token output ceiling,
result persistence/LRU and usage settlement remain required. An unchanged save
or duplicate caller may reuse work for the same saved-change identity; a similar
historical profile does not fulfill a new saved change. Existing recommendation
storage, ownership and retention behaviour remain in place.
