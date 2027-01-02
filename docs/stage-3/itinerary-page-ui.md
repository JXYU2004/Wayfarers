# Stage 3.6.1: itinerary page UI (#79)

The local route `/itinerary/preview` is a sample-only presentation of the existing
[itinerary example](itinerary-example.json), validated through the shared
[`itinerarySchema`](../../src/modules/itinerary/contract.ts). It is separate from
any future saved-itinerary route and never substitutes fixture data for a saved
trip. The preview is labelled on the page and excluded from indexing.

## Presentation and inputs

[`ItineraryView`](../../src/components/itinerary/ItineraryView.tsx) accepts a
validated `Itinerary`, a display `title`, a `destination` label and an optional
`preview` flag. The view does not obtain these values from authentication, browser
storage or API calls. Future integration can supply real validated content.

Desktop uses the agreed five columns: day/date, activities, food, accommodation
and practical notes. Tablet groups the fields into two columns; narrow screens
stack them. All dates are formatted explicitly in UTC to preserve calendar dates.
Empty activity blocks, null meals and empty accommodation/remark arrays have
explicit fallback text. Other food stops and multiple entries are supported.

Native day anchors and a skip link provide keyboard navigation. The collapsible
chat panel is labelled Coming later and has no active composer or send action. Returning
to Discover uses an ordinary explicit link without prefetching its page.

The page reuses the existing typography, theme variables, brand mark and icons.
Its CSS module does not modify the approved Discover or survey styles.

## Scope and verification

This implements the page layout only. It introduces no itinerary retrieval,
persistence, generation, quota handling, ownership logic or functional chat.
Whole-page loading/error/quota demonstrations belong to #80; live integration
belongs to the later backend milestones.

`tests/e2e/itinerary-preview.spec.ts` checks the exact example fields, empty values,
calendar labels, keyboard anchors, absence of business API/provider requests and
responsive layout from 320 to 1920px. It also writes ignored desktop/mobile
screenshots. Run it with `npm run test:e2e -- itinerary-preview.spec.ts`, with the
same blank service configuration used by `verify:deployment`.

Verified on the #79 working diff based on `0ac552e`:

- All 696 unit tests passed; types, lint, formatting and the production build passed.
- The focused itinerary browser suite passed 10 tests across desktop, tablet and
  mobile. Two duplicate width-sweep cases are intentionally skipped; the desktop
  case explicitly checks all nine widths.
- The preview made no business API or provider requests during navigation and reload.

This is targeted UI verification, not a full stage or merge regression run.
