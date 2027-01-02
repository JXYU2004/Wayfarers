# Kyoto baseline: v1 versus v2

Both runs used the same original source fixture, Stage 3.1 output contract, configured model (gemini-3.5-flash-lite) and provider settings. V2 made one expressly authorised generation attempt; no other sample was sent to Gemini.

[V1 result](../2027-01-02T061943Z-baseline/result.md) · [V2 result](result.md) · [V1 prompt](v1-prompt.txt) · [V2 prompt](prompt.txt) · [Machine-readable comparison](comparison.json)

| Measurement           |   V1 |   V2 | Observed change |
| --------------------- | ---: | ---: | --------------: |
| Provider latency (ms) | 1926 | 2023 |       +97 (+5%) |
| Input tokens          |  797 | 1053 |   +256 (+32.1%) |
| Output tokens         |  524 |  445 |    -79 (-15.1%) |
| Total tokens          | 1321 | 1498 |   +177 (+13.4%) |
| Activity entries      |   10 |    5 |       -5 (-50%) |

## Review observations

- **Structure and preferences — Preserved:** Both dates and selected Nijo Castle/Nishiki Market visits appear. Vegetarian preferences, a station-area hotel and extra airport transfer time remain represented.
- **Concision and meal duplication — Improved in this sample:** Activity entries fell from ten to five. Ordinary lunches and dinners are no longer repeated as separate activities; output tokens fell by 79.
- **Hotel assumption — Improved in this sample:** The explicit first-morning hotel check-in instruction from v1 is absent.
- **Timing — Unresolved:** V2 still links an 8 am start to the Nijo Castle visit and says to depart early for the airport, despite missing opening/flight information. The opening-hours reminder present in v1 is absent.
- **Specificity — Mixed:** Both selected visits remain named, but v1 named Pontocho Alley in the evening while v2 offers a generic station-neighbourhood/free-time suggestion. Meal venues remain generic.

## Recommendation

Keep v1 as the default. Review the v2 result with the user before a further timing/specificity revision or any additional live cases.

## Limits

- One output per prompt; these observations do not establish repeatable quality, latency or token savings.
- Token totals are not a priced monetary-cost comparison.
- Opening hours, schedules and travel facts were not independently verified.
- The other three v2 cases have offline validation only; no live call was made for them.
