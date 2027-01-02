# Initial itinerary quality follow-up work

The user accepted **initial-itinerary-v5 as the chosen prompt for #67**, based on
the [four-case acceptance review](initial-itinerary-v5-acceptance-review.md).
The following are documented limitations and future improvements. They do not
block completion of the initial prompt experiment, and no v6 or extra model call
is authorised by this register.

| Follow-up                                        | Observed evidence                                                                                                                                                          | Intended improvement and review                                                                                                                                                                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ordinary ending locations and final-day planning | Both station-ending representative trips become assumed departures with entirely empty final days. This also weakens local prioritisation in the short Kyoto trip.         | Distinguish a supplied airport/departure arrangement from an ordinary ending location. Preserve useful optional final-day plans where feasible, without inventing departure events or clock times. Keep the existing flexibility for unknown airport times. |
| Access-dependent evening suggestions             | The longer trip suggests a museum-garden-area outing in the evening without a relevant opening/access caveat. Availability was not verified.                               | Qualify access-dependent suggestions, add relevant confirmation guidance or choose a suitable alternative. Check added venues as well as selected ones. Do not represent access or opening details as verified without evidence.                            |
| Conditional practical notes and repetition       | Long-lunch and identical daily rest-break wording appears in cases that did not request those specific commitments; the seated-break request becomes generic rest wording. | Apply practical notes to the actual original form and both instruction fields. Preserve specific rest needs, avoid repeated generic filler and retain concise output without silently dropping requested commitments.                                       |
| Accommodation and booking language               | A generic hotel is described as offering step-free access; some lunches are described as "Reserved" without a supplied booking.                                            | Present accommodation/access needs as selection criteria requiring confirmation. Distinguish planning time for lunch from claiming a reservation or confirmed arrangement.                                                                                  |
| Routing and feasible local priorities            | Optional return trips can add backtracking; walking/transfer suitability is unverified. The dispersed case omits nearby food interests while its final day is unused.      | Review route grouping, walking limits and local priorities after correcting timing assumptions. Continue accepting feasibility-driven omissions without a minimum coverage count, required explanation or omission-only retry.                              |
| Food and practical specificity                   | Meal suggestions are often generic, with some ingredient/access reminders lost between revisions.                                                                          | Add useful area/venue detail only when supportable. Retain relevant vegetarian-ingredient confirmation guidance and honest uncertainty. Avoid inventing businesses, availability or bookings.                                                               |

The exact observations and raw outputs are linked from the acceptance review.
They remain unchanged. The review does not assert that an unverified venue is
closed or inaccessible; it identifies missing qualification and confirmation.

Resource limits and repeated latency/token evaluation remain within **#71**.
The saved runs provide measured token usage, not a current-pricing monetary-cost
calculation or a repeated reliability benchmark. Live evaluation continues to
require explicit authorisation, separate from routine offline checks.

These quality observations should remain prompt/review concerns. Do not add hard
selected-place coverage or access gates, mandatory omission explanations, repair
requests or automatic retries solely to eliminate them. Follow-up discussion/chat
work is separate in #68; application integration belongs to its later stages.

For the accepted initial experiment, select v5 explicitly with `--prompt v5`,
`prepareInitialItineraryRequest(input, "v5")` or
`generateInitialItinerary(input, { prompt: "v5" })`. The implicit legacy v1 default
is preserved; changing it is a separate implementation decision.
