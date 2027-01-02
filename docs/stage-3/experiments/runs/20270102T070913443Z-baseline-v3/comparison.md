# Kyoto baseline: v1 / v2 / v3 comparison

Same original fixture, configured model (`gemini-3.5-flash-lite`) and provider limits. Each version has one authorised live observation. The v3 run was made on 2 January 2027 at 07:09 UTC with a 60-second deadline, an 8,192-token output cap, one attempt and no retries or continuation.

[V1 result](../2027-01-02T061943Z-baseline/result.md) · [V2 result](../20270102T065316978Z-baseline-v2/result.md) · [V3 result](result.md) · [Structured comparison](comparison.json)

| Measurement                     |    V1 |    V2 |    V3 |
| ------------------------------- | ----: | ----: | ----: |
| Provider latency (ms)           | 1,926 | 2,023 | 1,621 |
| Runner time (ms)                | 2,748 | 2,445 | 1,954 |
| Prepared input characters/bytes | 5,549 | 6,977 | 8,094 |
| Input tokens                    |   797 | 1,053 | 1,274 |
| Output tokens                   |   524 |   445 |   241 |
| Total tokens                    | 1,321 | 1,498 | 1,515 |
| Activity entries                |    10 |     5 |     3 |

Compared with v2, v3 used 204 fewer output tokens (-45.8%), 221 more input tokens (+21.0%) and 17 more total tokens (+1.1%). Its provider latency was 402ms lower (-19.9%). Compared with v1, total tokens rose by 194 (+14.7%). These are single-run observations, not proof of repeatable savings or speed and not a priced cost comparison.

Prepared input size counts instructions, serialized input and schema; it is separate from provider token counts and wire bytes.

## Observed quality

| Area                                   | Assessment                              | V1                                                                                        | V2                                                                                                 | V3                                                                                                                                                                                                                                                  |
| -------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structure and selected visits          | Preserved in this sample                | Both trip dates and selected Nijo Castle/Nishiki Market visits appear.                    | Both dates and both selected visits appear.                                                        | Both dates and both selected visits remain. Vegetarian meals and a midrange Kyoto Station hotel area are represented. No coverage gate was added.                                                                                                   |
| Unsupported morning timing and arrival | Improved in this sample                 | Assumes arrival and hotel check-in, then an 8 am castle visit.                            | Assumes arrival and still links an 8 am start to the castle visit; no explicit check-in.           | Starts from Kyoto Station with an unhurried start; no arrival event, early hotel check-in or fixed castle clock time is asserted. The early-start preference is less explicit.                                                                      |
| Final-day airport timing               | Improved, conservatively sparse         | Assigns checkout and a vague stroll to the morning, with airport travel in the afternoon. | Chooses an early departure and places airport preparations in the afternoon without an event time. | All final-day activity blocks are empty; remarks retain the required airport transfer and ask to confirm its train schedule/window. No early departure or time block is invented. This is conservative rather than a complete timed final-day plan. |
| Evening specificity                    | Improved over v2; v1 also named an area | Names Pontocho Alley for a relaxed walk, then repeats ordinary dinner in activities.      | Offers generic free time around the unnamed station neighbourhood.                                 | Names a quiet evening walk in the Gion neighbourhood near Shijo-Dori. It is locatable at area level and concrete, but optionality, route distance and access are not verified or explicit.                                                          |
| Opening/access reminder                | Unresolved                              | Explicitly asks to check Nijo Castle opening hours.                                       | Omits that reminder.                                                                               | Still omits a relevant opening/access confirmation note despite the new instruction. Schema success does not establish prompt compliance.                                                                                                           |
| Original pacing instructions           | Less explicit; needs review             | Uses leisurely lunch wording and includes a food/snack break.                             | Explicitly allows a long lunch and regular breaks.                                                 | Uses unhurried/at-your-own-pace wording but does not explicitly retain the original long-lunch and regular-break notes. The airport transfer note also does not explicitly allocate the requested extra buffer.                                     |
| Concision and food specificity         | Shorter, with remaining generic content | Ten activity entries; ordinary lunch/dinner repeated as activities.                       | Five activity entries; ordinary meal duplication removed.                                          | Three activity entries and 241 output tokens; ordinary meals stay in food. Meals remain generic rather than named venues, and final-day hotel breakfast is still a suggestion rather than a confirmed arrangement.                                  |

## Review decision

Keep v1 as default. Review v3 with the user: it improves unsupported timing and evening specificity in this sample, but misses the opening/access reminder and weakens some explicit pacing/buffer instructions. No additional call or prompt revision is authorised by this result.

## Limits

- One live output per version, not a controlled repeated benchmark; quality, latency and token differences may vary.
- Actual token counts are recorded, but no current pricing or monetary cost calculation was performed.
- Opening hours, access, routing, walking distances, meal availability and schedules were not independently verified.
- Only the Kyoto baseline has a live v3 observation; the other three representative cases remain offline-only and require separate authorisation.
- The opening/access reminder and some explicit original pacing/buffer instructions are still missing. V3 is not promoted to default and #67 remains open for human review and representative evidence.
