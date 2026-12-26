# Wayfarers Stage 1: personalisation inputs

Persistence integration updated on 4 December 2026. This document describes the current four-step form, its request contract, and the supplied Supabase migration. It distinguishes code-supported persistence from a verified live write: **Supabase credentials were unavailable during this work; no live database persistence is claimed.**

## Source of truth

| Concern                                                 | Implementation                                                                                                                   |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Profile keys and TypeScript types                       | [`src/modules/travel-profile/types.ts`](../../src/modules/travel-profile/types.ts)                                               |
| Defaults, option labels, presets and date helpers       | [`src/modules/travel-profile/travel-options.ts`](../../src/modules/travel-profile/travel-options.ts)                             |
| Shared frontend and API validation                      | [`src/modules/travel-profile/contract.ts`](../../src/modules/travel-profile/contract.ts)                                         |
| Four steps, draft state, review navigation and submit   | [`src/modules/travel-profile/ui/Onboarding.tsx`](../../src/modules/travel-profile/ui/Onboarding.tsx) and sibling step components |
| Request validation and response codes                   | [`src/app/api/trips/route.ts`](../../src/app/api/trips/route.ts)                                                                 |
| Server submission validation and coordination           | [`src/modules/travel-profile/server.ts`](../../src/modules/travel-profile/server.ts)                                             |
| Whole-questionnaire RPC and response mapping            | [`src/modules/travel-profile/storage.ts`](../../src/modules/travel-profile/storage.ts)                                           |
| Current schema, relational mappings and access controls | [Form schema](../database/form-schema.md) and [factories](../database/form-factories.md)                                         |
| Copyable, complete request example                      | [`personalisation-example.json`](personalisation-example.json)                                                                   |

SQL owns the current JSON-to-relational mapping, documented in [form-schema.md](../database/form-schema.md#field-mapping). The older snake_case column names in the inventory tables below describe the legacy questionnaire representation; they are not application-side RPC arguments. The current application sends all 24 camelCase questionnaire keys together as p_json.

## Inventory and intended-scope comparison

The intended scope contains **29 numbered logical fields**, all represented in the current form. The implementation additionally collects a trip name and three manually starred favourites as two extra logical inputs, so there are **31 actual logical profile inputs**: 9 trip details, 8 individual interest scores, 1 group of three manually chosen favourites, 6 travel-style fields and 7 practical fields. These occupy **24 top-level `TravelProfile` keys** because the eight scores share the `interests` object. The optional preset picker is an additional UI shortcut, not another stored profile field. Counts refer to logical values, not individual buttons or radio options.

| Intended area                                      | Implemented?             | Persistence and differences                                                                                                                                                                                                                             |
| -------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All eight trip-detail fields                       | Yes                      | Every value is retained in Form.json and decomposed by SQL. **Fields 5–8 are optional in the intended scope**, but companions and transport are required API keys with valid frontend defaults, and both location endpoints must currently be nonempty. |
| All eight interest categories, integer scores 0–10 | Yes                      | Stored in Form.json.interests and decomposed into Interest rows by SQL. All start at 5; the app cannot tell an untouched default from an explicit score of 5.                                                                                           |
| Interest presets/personas                          | Yes, five presets        | Applying a preset changes scores and favourites. Its **name is not included** in `TravelProfile`, local-storage drafts or API requests. Its selected appearance is local component state and resets on remount/refresh.                                 |
| Strongest three interests calculated from scores   | Not currently calculated | `topInterests` instead holds exactly three manually starred categories, or a preset's predefined favourites. Scores and favourites can disagree. Preserve both sources; do not describe these stars as a calculated ranking.                            |
| All six travel-style fields                        | Yes                      | Includes optional `styleNotes`, separate from practical notes.                                                                                                                                                                                          |
| All seven practical fields                         | Yes                      | Prior visits and activities to avoid are free-text strings, not arrays. Budget is a category, with no monetary amount or currency.                                                                                                                      |
| Trip duration                                      | Derived                  | Calculated from dates for display; not collected or stored as a separate column.                                                                                                                                                                        |
| Review and submission                              | Yes                      | Review displays every score and all populated fields, with edit actions. Empty optional notes are omitted from review.                                                                                                                                  |

No intended field is entirely absent from the UI. However, fields 27–28 are currently narrative strings rather than the intended arrays/structured selections, and optionality differs for fields 5–8. No `TravelProfile` field is dropped by the database adapter. This verifies the mapping and supplied schema, not that a migration has been applied to an external project. UI-only state that is not persisted includes preset name, uncommitted destination text and form error/loading state. Only catalogue countries can be committed, using Enter, the add button or blur.

Persisted metadata not collected as visible form fields: row `id`, `session_id`, and `created_at`. The success screen shows the ID; session and timestamp are not shown. Draft-only `version` and `step` are stored in the browser but not in the database.

## How to read the data dictionary

Field numbers match the requested 1–29 list exactly. The step is specified in each subsection and applies to every row beneath it. The snake_case column identifiers in the mapping are the current database keys. The live API still uses the actual camelCase keys shown on the left; changing those during a visual refinement would break existing clients/drafts. The legacy nested JSON key `hiddenGems` is preserved in both the API and stored JSONB; `hidden_gems` would be a future versioned naming normalisation, not an accepted current key. Each row gives display name, actual frontend/API key, recommended database column (the existing name), meaning/purpose, data type, allowed values, requirement/default, validation and a realistic example.

- **Entered:** typed user text, dates or numbers.
- **Selected:** predefined options, slider scores, presets and starred favourites. A traveller count can be typed or changed using buttons.
- **Calculated:** application-computed metadata or duration; not user inputs.
- **AI-inferred:** possible future interpretation, not collected or generated in Stage 1.

“Required with default” means the complete API request must contain a valid value, but users can accept the frontend default without interacting. The server does **not** supply missing defaults. “Optional text” means users may leave it empty; the current request still requires the key as a string, and the database stores `''`, not SQL `NULL`.

Shared rules: location strings are trimmed and limited to 120 characters. Notes are trimmed and limited to 2,000 characters. Scores are integers from 0 through 10. Full validation runs on both the frontend and backend with the same schemas; structurally valid browser drafts may be incomplete. SQL validation is described separately below because it is less strict for certain fields.

### Step 1 — Trip details (fields 1–8)

| Field no. | Display name / meaning and future purpose                                                | Input origin                             | Frontend/API key → database column       | Data type and allowed values                                     | Required? / frontend default                                       | Validation                                                                                                                                    | Example                                 |
| --------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 1         | Destinations — catalogue countries; determines geographic planning scope                 | Entered, with optional quick-add buttons | `destinations` → `destinations`          | `string[]` → `text[]`; ordered destination list                  | Required; `[]` initially invalid                                   | 1–10 distinct countries from the catalogue.                                                                                                   | `["Japan", "Italy"]`                    |
| 2         | Departure date — trip's start calendar date; anchors timing and season                   | Entered date                             | `departureDate` → `departure_date`       | `string` → `date`; `YYYY-MM-DD`                                  | Required; `""` initially invalid                                   | Real, round-tripping ISO calendar date. No current future-date requirement.                                                                   | `"2027-04-03"`                          |
| 3         | Return date — trip's end calendar date; constrains available time                        | Entered date                             | `returnDate` → `return_date`             | `string` → `date`; `YYYY-MM-DD`                                  | Required; `""` initially invalid                                   | Valid date strictly after departure; same-day trips are rejected.                                                                             | `"2027-04-10"`                          |
| 4         | Number of travellers — group size; helps size transport and accommodation                | Entered number / selected counter        | `travellers` → `travellers`              | `number` → `smallint`; integers 1–50                             | Required with default `2`                                          | Integer in range. Must equal 1 when companions is `solo`. Selecting Solo sets it to 1; increasing it afterwards requires changing companions. | `2`                                     |
| 5         | Travel companions — group relationship; guides suitable experiences                      | Selected                                 | `companions` → `companions`              | String → `text`; `solo`, `friends`, `family`, `partner`, `other` | **Currently required with default `partner`; intended optional**   | Exact enum; solo/count consistency rule above. `other` has no additional text field.                                                          | `"partner"`                             |
| 6         | Starting location — start point for the itinerary; supports route sequencing             | Entered                                  | `startingLocation` → `starting_location` | String → `text`                                                  | **Currently required; intended optional**; `""` initially invalid  | 1–120 trimmed characters. No geocoding or requirement to match a destination.                                                                 | `"Kyoto Station, Japan"`                |
| 7         | Ending location — trip's endpoint; supports route sequencing                             | Entered                                  | `endingLocation` → `ending_location`     | String → `text`                                                  | **Currently required; intended optional**; `""` initially invalid  | 1–120 trimmed characters. May equal starting location. No automatic fallback.                                                                 | `"Kansai International Airport, Japan"` |
| 8         | Transport preference — intended mode for travelling around; constrains route feasibility | Selected                                 | `transport` → `transport`                | String → `text`; `public`, `car`, `combination`, `undecided`     | **Currently required with default `undecided`; intended optional** | Exact enum. Labels: Public transport, Rental car, Combination, Not decided yet.                                                               | `"public"`                              |

Starting location is not separately identified as a traveller's home or international departure origin. There is no separate home-airport field; do not infer one from this free text.

### Step 2 — Travel interests (fields 9–16, plus an existing extra control)

All eight rows below are **selected integer scores**, required in the API and defaulting to **5**. They are nested keys inside the one required `interests` object, mapped without key renaming into `interest_scores` JSONB. Valid range is **0–10 inclusive, step 1**. Interpret 0 as no interest, 5 as a neutral/middle preference and 10 as strongest interest. Scores are independent; they need not sum to 10 or 100. A score of 0 is not a substitute for an explicit activity exclusion.

| Field no. | Display name                    | Frontend/API key → JSONB path                           | Description / future personalisation purpose                                    | Data type / allowed values | Required? / default | Validation             | Example |
| --------- | ------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------- | ------------------- | ---------------------- | ------- |
| 9         | Nature & scenery                | `interests.nature` → `interest_scores.nature`           | Landscapes, beaches, mountains and natural attractions; prioritise nature stops | Integer 0–10               | Required / `5`      | Integer, min 0, max 10 | `8`     |
| 10        | Adventure & outdoors            | `interests.adventure` → `interest_scores.adventure`     | Hiking, skiing and outdoor activities; weight active experiences                | Integer 0–10               | Required / `5`      | Integer, min 0, max 10 | `4`     |
| 11        | Cities & culture                | `interests.culture` → `interest_scores.culture`         | Museums, history and architecture; weight cultural stops                        | Integer 0–10               | Required / `5`      | Integer, min 0, max 10 | `9`     |
| 12        | Food & local experiences        | `interests.food` → `interest_scores.food`               | Cuisine, cafés and markets; prioritise food experiences                         | Integer 0–10               | Required / `5`      | Integer, min 0, max 10 | `10`    |
| 13        | Shopping & entertainment        | `interests.shopping` → `interest_scores.shopping`       | Shopping, nightlife and entertainment; allocate relevant time                   | Integer 0–10               | Required / `5`      | Integer, min 0, max 10 | `5`     |
| 14        | Photography & sightseeing       | `interests.photography` → `interest_scores.photography` | Landmarks and viewpoints; weight scenic/photogenic stops                        | Integer 0–10               | Required / `5`      | Integer, min 0, max 10 | `7`     |
| 15        | Relaxation & leisure            | `interests.relaxation` → `interest_scores.relaxation`   | Spas, beaches and downtime; reserve lighter activities                          | Integer 0–10               | Required / `5`      | Integer, min 0, max 10 | `6`     |
| 16        | Hidden gems & local discoveries | `interests.hiddenGems` → `interest_scores.hiddenGems`   | Local favourites and less-touristy places; diversify discovery                  | Integer 0–10               | Required / `5`      | Integer, min 0, max 10 | `9`     |

#### Existing extra control — outside the 29 numbered fields

| Display name               | Input origin                    | Frontend/API key → database column | Description / purpose                                  | Type / allowed values                                     | Required? / default              | Validation                                                                                                           | Example                             |
| -------------------------- | ------------------------------- | ---------------------------------- | ------------------------------------------------------ | --------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Star your three favourites | Selected star buttons or preset | `topInterests` → `top_interests`   | Explicit priorities, independently of numerical scores | `InterestKey[]` → `text[]`; the eight interest keys above | Required; `[]` initially invalid | Exactly 3 unique known keys. A fourth star is disabled until one is removed. No requirement to match highest scores. | `["food", "culture", "hiddenGems"]` |

#### Optional presets/personas

The **Interest preset** control is selected, optional and initially unselected. Allowed names and exact effects follow. Applying one replaces all eight scores and the three favourites; users may then edit either. It is a convenience for providing the existing inputs and has no independent column or API key. Do not invent a saved persona from the selected button.

Score order: nature, adventure, culture, food, shopping, photography, relaxation, hiddenGems.

| Preset name        | Scores in that order        | Preselected `topInterests`             |
| ------------------ | --------------------------- | -------------------------------------- |
| Nature lover       | `[10, 7, 4, 5, 2, 9, 7, 8]` | `nature`, `photography`, `hiddenGems`  |
| Adventure seeker   | `[8, 10, 4, 6, 2, 7, 3, 9]` | `adventure`, `hiddenGems`, `nature`    |
| Culture enthusiast | `[4, 3, 10, 8, 6, 8, 5, 9]` | `culture`, `hiddenGems`, `photography` |
| Food explorer      | `[5, 4, 8, 10, 6, 6, 5, 9]` | `food`, `hiddenGems`, `culture`        |
| Relaxed traveller  | `[8, 2, 5, 8, 4, 6, 10, 6]` | `relaxation`, `nature`, `food`         |

The culture preset chooses photography over food when both score 8. There is no general tie-breaking/ranking algorithm currently. Slider edits clear the local preset selection but do not change starred favourites.

### Step 3 — Travel style (fields 17–22)

| Field no. | Display name / meaning and future purpose                                                      | Input origin | Frontend/API key → database column         | Data type and allowed values                                                                                          | Required? / frontend default     | Validation                                    | Example                          |
| --------- | ---------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------- | -------------------------------- |
| 17        | Travel pace — desired activity density; influences daily load                                  | Selected     | `pace` → `travel_pace`                     | String → `text`; `relaxed`, `balanced`, `packed`                                                                      | Required with default `balanced` | Exact enum                                    | `"balanced"`                     |
| 18        | Adventure level — desired intensity; guides suitability and physical demands                   | Selected     | `adventureLevel` → `adventure_level`       | String → `text`; `easy` (Easy-going), `moderate`, `adventurous`                                                       | Required with default `moderate` | Exact enum                                    | `"moderate"`                     |
| 19        | Tourist preference — preference for iconic or local places; guides discovery mix               | Selected     | `touristPreference` → `tourist_preference` | String → `text`; `iconic` (Iconic attractions), `local` (Local life & hidden gems), `mixture` (A mixture of both)     | Required with default `mixture`  | Exact enum                                    | `"mixture"`                      |
| 20        | Daily schedule — preferred day-start pattern; guides activity timing                           | Selected     | `dailySchedule` → `daily_schedule`         | String → `text`; `early` (Early starts), `flexible` (Flexible schedule), `late` (Late mornings)                       | Required with default `flexible` | Exact enum; no exact clock time collected     | `"early"`                        |
| 21        | Free time preference — desired flexibility; guides unscheduled blocks                          | Selected     | `freeTime` → `free_time_preference`        | String → `text`; `structured` (A structured schedule), `some` (Some free time), `spontaneous` (Spontaneous exploring) | Required with default `some`     | Exact enum                                    | `"some"`                         |
| 22        | Additional travel instructions — habits, rhythm and stylistic preferences beyond fixed choices | Entered      | `styleNotes` → `style_notes`               | String → `text`; free text                                                                                            | Optional text; `""`              | Trim, ≤2,000 characters; no automatic parsing | `"Leave time for a long lunch."` |

Adventure **interest** measures how much a user likes the category; adventure **level** expresses their desired intensity. Pace and free-time preference likewise capture different dimensions and should remain separate.

### Step 4 — Practical preferences (fields 23–29)

| Field no. | Display name / meaning and future purpose                                                                      | Input origin      | Frontend/API key → database column                   | Data type and allowed values                                                                                         | Required? / frontend default     | Validation                                                             | Example                                      |
| --------- | -------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| 23        | Budget preference — relative spending comfort; guides product/experience tier                                  | Selected          | `budget` → `budget`                                  | String → `text`; `budget`, `midrange` (Mid-range), `premium`, `luxury`, `undecided` (Not decided)                    | Required with default `midrange` | Exact enum; no currency, amount or per-day limit                       | `"midrange"`                                 |
| 24        | Accommodation preference — preferred stay type; guides suitable lodging                                        | Selected          | `accommodation` → `accommodation`                    | String → `text`; `hostels`, `hotels`, `resorts`, `flexible`                                                          | Required with default `hotels`   | Exact enum                                                             | `"hotels"`                                   |
| 25        | Maximum daily travel time — desired daily transit allowance; limits route spread                               | Selected dropdown | `dailyTravelTime` → `max_daily_travel_time`          | String → `text`; `under1` (<1 hour), `1to2` (1–2 hours), `2to3` (2–3 hours), `3to5` (3–5 hours), `flexible`          | Required with default `1to2`     | Exact enum; qualitative bands, not minute values                       | `"1to2"`                                     |
| 26        | Walking preference — walking tolerance; guides activity distance                                               | Selected dropdown | `walking` → `walking`                                | String → `text`; `minimal` (Minimal walking), `moderate` (Moderate walking), `extensive` (Extensive walking is fine) | Required with default `moderate` | Exact enum; no step/km limit                                           | `"moderate"`                                 |
| 27        | Previously visited places — travel history, including revisit preferences; reduces unwanted repeats            | Entered           | `visitedPlaces` → `visited_places`                   | String → `text`; narrative text, **not an array**                                                                    | Optional text; `""`              | Trim, ≤2,000 characters. No place matching or deduplication            | `"Tokyo and Nara; happy to revisit Kyoto."`  |
| 28        | Activities to avoid — explicit dislikes/exclusions; provides constraints                                       | Entered           | `avoidActivities` → `activities_to_avoid`            | String → `text`; narrative text, **not an array**                                                                    | Optional text; `""`              | Trim, ≤2,000 characters. No structured activity taxonomy               | `"Theme parks and strenuous hikes."`         |
| 29        | Additional practical instructions — other practical constraints; guides dietary, access or accommodation needs | Entered           | `additionalInstructions` → `additional_instructions` | String → `text`; free text                                                                                           | Optional text; `""`              | Trim, ≤2,000 characters; constraints are not automatically interpreted | `"Vegetarian meals; hotels near a station."` |

**Fields 22 and 29 remain separate:** `styleNotes` expresses how the traveller likes a day to feel; `additionalInstructions` holds practical needs and other constraints. They have separate controls, validation entries, review labels and database columns. Do not merge them or replace one with the other. A future AI system should consume both and clarify conflicting instructions.

Trip name is the first required input: `tripName` in the JSON contract maps to `Trip.trip_name TEXT NOT NULL`. Drafts may leave it blank; submission rejects blank/whitespace names. See [countries and trip names](../database/countries.md).

## Calculated, technical and future inferred values

| Value                                              | Origin / type / example                                               | Current storage and validation                                                                                                                                      | Recommendation / use                                                                                                                                                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Duration                                           | Calculated from date difference; `{ "nights": 7, "days": 8 }`         | Not submitted or stored. UTC date arithmetic avoids daylight-saving drift; days = nights + 1.                                                                       | Calculate when needed; do not collect duration separately.                                                                                                                                                                              |
| Score-ranked strongest interests                   | Potential calculation, e.g. `food`, `culture`, `hiddenGems`           | **Not implemented**; distinct from manually starred `topInterests`.                                                                                                 | Derive from scores in a consumer. Define deterministic tie handling, such as canonical interest order, and retain equal-score information; an all-5 profile is not evidence of three uniquely strong interests. No extra column needed. |
| API `id`; legacy draft `profileId`                 | Supabase user UUID after a confirmed save                             | API id is Form.user_id. V1 is imported only after confirmation. V2 stores the verified owner and canonical saved baseline; local fields never authorize API access. | Stable across full Form replacements.                                                                                                                                                                                                   |
| Draft `sessionId`                                  | App-generated legacy UUID                                             | Legacy v1 validation only; no longer written by the current UI. No authentication role.                                                                             | Supabase cookies carry the actual session credentials.                                                                                                                                                                                  |
| `createdAt` / `updatedAt`                          | Database Form timestamps                                              | Returned from the replacement Form; accepts ISO offsets/microseconds.                                                                                               | Not account age; both are generated afresh on full replacement.                                                                                                                                                                         |
| Draft `version` / `step`                           | App state: literal `2` and integer `0..4`; legacy `1` imported safely | Browser-only envelope; 0–3 are steps, 4 is review.                                                                                                                  | Restores the survey, not a personalisation input.                                                                                                                                                                                       |
| Persona, suitability, semantic place/activity tags | Possible later AI inferences                                          | **No AI calls, inferred profile attributes, destination lookup or itinerary generation exist in Stage 1.**                                                          | Future AI may interpret explicit answers, with uncertainty and provenance; never overwrite original answers with an inference.                                                                                                          |

## Data flow and submission contract

1. Controls update the single `TravelProfile` in `Onboarding`. Steps render from that same state, so back/next and review editing retain answers. Temporary destination text becomes a profile value only when added.
2. On opening, the shared draft helper validates local records and verifies owner identity before applying owned answers. V2 revisions live under `wayfarers:travel-profile:v2:<revision>` with owner/baseline metadata. Legacy v1 drafts require confirmation. Incomplete drafts cannot resume beyond their first invalid step. Writes remain debounced by 250 ms; failed storage retains current-visit answers in memory. See [draft recovery](draft-recovery.md).
3. Continue validates the current step. Review submission validates the complete profile. The frontend uses parsed, trimmed values for the API request; local drafts can retain pre-trim text. Review therefore shows entered text, while saved text is trimmed.
4. The browser sends `POST /api/trips` with `Content-Type: application/json` and the envelope below. The API checks browser origin when present, JSON content type, a 32,768-byte UTF-8 body limit and the full shared profile schema before accessing the database.
5. Before submission, the browser reuses or establishes a Supabase anonymous session in cookies. The service verifies its JWT and sends the complete validated questionnaire to insert_or_update_form as p_json. SQL derives auth.uid(), serializes saves per owner, replaces the current Form and populates relational rows atomically. The response maps id from user_id, timestamps from Form and answers from Form.json. Ordinary requests use a publishable key and the user token; no privileged client is introduced.
6. A valid response returns `{ "profile": { "id": "…", "createdAt": "…", "updatedAt": "…", "answers": { "…": "…" } } }`. Only after response validation does the browser show success and clear the submitted draft revision, preserving newer edits from other tabs. Failures retain answers and allow retry. The frontend guards against duplicate in-flight requests and uses a 20-second timeout.
7. A future AI consumer could read authorised stored profiles, derive duration and rankings, and combine constraints with weighted interests. No such consumer is added by this work.

The complete JSON below is also available as [`personalisation-example.json`](personalisation-example.json). It represents one fictional solo traveller and is valid for the **current** API; all 29 intended fields plus the existing extra `topInterests` control are included, with no speculative keys or migrated formats. It deliberately uses the current camelCase API envelope, rather than mislabelling a snake_case database row as a valid HTTP request.

```json
{
  "profile": {
    "tripName": "Spring holiday",
    "destinations": ["Japan", "Italy"],
    "departureDate": "2027-04-03",
    "returnDate": "2027-04-10",
    "travellers": 1,
    "companions": "solo",
    "startingLocation": "Kyoto Station, Japan",
    "endingLocation": "Kansai International Airport, Japan",
    "transport": "public",
    "interests": {
      "nature": 8,
      "adventure": 4,
      "culture": 9,
      "food": 10,
      "shopping": 5,
      "photography": 7,
      "relaxation": 6,
      "hiddenGems": 9
    },
    "topInterests": ["food", "culture", "hiddenGems"],
    "pace": "balanced",
    "adventureLevel": "moderate",
    "touristPreference": "mixture",
    "dailySchedule": "early",
    "freeTime": "some",
    "styleNotes": "Start around 8 am. Leave time for a long lunch and one unplanned afternoon.",
    "budget": "midrange",
    "accommodation": "hotels",
    "dailyTravelTime": "1to2",
    "walking": "moderate",
    "visitedPlaces": "Tokyo and Nara on a previous trip. Happy to revisit Kyoto.",
    "avoidActivities": "Theme parks and strenuous mountain hikes.",
    "additionalInstructions": "Prefer vegetarian meals and hotels near a train station."
  }
}
```

| HTTP status | Actual behaviour                                                                         |
| ----------- | ---------------------------------------------------------------------------------------- |
| 200         | Profile created or updated; returns canonical metadata and saved answers.                |
| 400         | Malformed JSON.                                                                          |
| 401         | Missing or invalid authentication; draft retained.                                       |
| 403         | Browser origin does not match the public host/protocol.                                  |
| 413         | Request body exceeds 32 KiB, including JSON overhead and UTF-8 bytes.                    |
| 415         | Unsupported content type.                                                                |
| 422         | Shared validation failed; returns a message and field-error map.                         |
| 503         | Configuration unavailable or authentication temporarily unavailable; retry is available. |
| 502         | Database operation failed; no success confirmation.                                      |

For 422 responses, the API returns field errors, but the current frontend submission handler displays the API message as a general error; it does not apply that remote error map to fields. Locally detected errors are shown inline before submission. Maximum per-field lengths do not guarantee the whole request fits 32 KiB, especially with multibyte text.

## Historical database structure (before #12)

The table below documents the old trip_profiles representation preserved in the restricted archive. It is historical reference only. The current schema stores the complete questionnaire in Form.json and uses SQL factories to populate related tables; see [the current field mapping](../database/form-schema.md#field-mapping). No application-side column decomposition remains.

| Column                    | PostgreSQL type    | Nullability / SQL default     | Source and constraint                                |
| ------------------------- | ------------------ | ----------------------------- | ---------------------------------------------------- |
| `id`                      | `uuid` primary key | NOT NULL; `gen_random_uuid()` | Generated on first insert; retained on updates       |
| `session_id`              | `uuid`             | Nullable; no default          | Legacy draft grouping; new requests omit it          |
| `user_id`                 | `uuid`             | Required on new/changed rows  | Verified Supabase Auth owner; foreign key and index  |
| `updated_at`              | `timestamptz`      | NOT NULL; `now()`             | Database-maintained timestamp on update              |
| `destinations`            | `text[]`           | NOT NULL; no default          | `destinations`; cardinality 1–10                     |
| `departure_date`          | `date`             | NOT NULL; no default          | `departureDate`                                      |
| `return_date`             | `date`             | NOT NULL; no default          | `returnDate`; strictly after departure               |
| `travellers`              | `smallint`         | NOT NULL; no default          | `travellers`; 1–50; solo requires 1                  |
| `companions`              | `text`             | NOT NULL; no default          | `companions`; checked enum                           |
| `starting_location`       | `text`             | NOT NULL; no default          | `startingLocation`; trimmed length 1–120             |
| `ending_location`         | `text`             | NOT NULL; no default          | `endingLocation`; trimmed length 1–120               |
| `transport`               | `text`             | NOT NULL; no default          | `transport`; checked enum                            |
| `interest_scores`         | `jsonb`            | NOT NULL; no default          | `interests`; historical SQL checked only object type |
| `top_interests`           | `text[]`           | NOT NULL; no default          | `topInterests`; 3 distinct allowed categories        |
| `travel_pace`             | `text`             | NOT NULL; no default          | `pace`; checked enum                                 |
| `adventure_level`         | `text`             | NOT NULL; no default          | `adventureLevel`; checked enum                       |
| `tourist_preference`      | `text`             | NOT NULL; no default          | `touristPreference`; checked enum                    |
| `daily_schedule`          | `text`             | NOT NULL; no default          | `dailySchedule`; checked enum                        |
| `free_time_preference`    | `text`             | NOT NULL; no default          | `freeTime`; checked enum                             |
| `style_notes`             | `text`             | NOT NULL; `''`                | `styleNotes`; ≤2,000 characters                      |
| `budget`                  | `text`             | NOT NULL; no default          | `budget`; checked enum                               |
| `accommodation`           | `text`             | NOT NULL; no default          | `accommodation`; checked enum                        |
| `max_daily_travel_time`   | `text`             | NOT NULL; no default          | `dailyTravelTime`; checked enum                      |
| `walking`                 | `text`             | NOT NULL; no default          | `walking`; checked enum                              |
| `visited_places`          | `text`             | NOT NULL; `''`                | `visitedPlaces`; ≤2,000 characters                   |
| `activities_to_avoid`     | `text`             | NOT NULL; `''`                | `avoidActivities`; ≤2,000 characters                 |
| `additional_instructions` | `text`             | NOT NULL; `''`                | `additionalInstructions`; ≤2,000 characters          |
| `created_at`              | `timestamptz`      | NOT NULL; `now()`             | Database-generated creation timestamp                |

The current migrations enforce one Form per Supabase user and expose the restricted insert_or_update_form factory for writes. Owner-only SELECT RLS protects private records; application roles cannot mutate tables directly. The original trip_profiles records remain archived. Returned answers remain editable. Loading on return (#8) restores the current Form for a usable session, with an explicit resume/load choice when unfinished local answers also exist. Owner/baseline-aware recovery and revision-safe cleanup are shared with #10; see [draft recovery](draft-recovery.md).

### Inconsistencies and recommendations for later agreement

These are documented recommendations, **not migrations or new collection fields introduced by this change**.

1. **Manual favourites versus score-derived rankings:** preserve `topInterests` as explicit favourites for existing clients/data. Future consumers may calculate a separate ranked view from scores. If the team wants to remove manual selection, agree on migration/compatibility and tie semantics first; do not silently reinterpret historical `top_interests`.
2. **Optional trip fields 5–8:** the intended optional companions, starting location, ending location and transport differ from the current complete-profile contract. A future version could permit SQL `NULL` for unanswered `companions`, `starting_location` and `ending_location`; retain `undecided` as the transport default if its meaning is explicitly accepted. Distinguish a missing endpoint from an inferred route point. This requires coordinated UI, draft-version, TypeScript, API, adapter and SQL changes; simply removing `required` from the controls would still fail backend validation. No such migration or validation relaxation is included here.
3. **History and exclusions as lists:** keep raw `visited_places` and `activities_to_avoid` text now; strings can contain qualifiers such as “happy to revisit.” If structured querying becomes necessary, add reviewed arrays (e.g. `visited_place_names text[]`, `avoided_activity_tags text[]`, default `[]`) alongside the raw text, or use related tables when canonical place/activity IDs exist. Do not split arbitrary prose on commas or pretend these arrays exist today.
4. **Application and SQL validation have distinct scope:** Zod validates the complete questionnaire. The factory guards required shapes, eight known score keys and three known distinct favourites; relational constraints enforce score ranges and destination lengths/uniqueness. Unknown top-level metadata is discarded. The SQL date constraint permits equal departure/return dates while the application requires a later return date. Additional non-bypassable application invariants remain a #11 review item.
5. **Defaults and optionality:** missing required keys, including optional-text keys, fail API validation; SQL note defaults do not change that. Frontend defaults for categories are conveniences, not backend defaults or proof of a deliberate selection. If “unanswered” must be distinguished later, explicitly agree on nullable answers or provenance metadata first.
6. **Budget and qualitative limits:** categories are not numeric budgets, exact walking distances or exact daily schedules. Future AI should ask for clarification when needed rather than infer exact limits. No new fields are added automatically.
7. **Input semantics:** starting/ending locations are unrestricted text, transport is a preference rather than a booking, and visited places may include desired revisits. Preserve user text and interpret cautiously in later stages.

## Verification and practical limits

The same Zod schemas serve steps and the submission endpoint. Unit tests cover invalid dates/counts/enums/scores, trimming, incomplete drafts, API responses, whole-questionnaire RPC arguments, response mapping, owner matching and retry behaviour. The documented request is checked against the real submission schema and its Markdown copy is compared with the JSON file. Browser checks exercise desktop/tablet/mobile navigation, values retained across all steps and refresh, presets/sliders/stars, review edits, the exact full submitted profile, loading, failure and retry. Survey success rendering is explicitly simulated and unit database clients are mocked. The authentication suite exercises the real SDK/JWT boundary; separate PostgreSQL/WASM and multi-connection PostgreSQL suites verify actual database behavior. See [integration verification](../database/form-integration.md) for evidence and limits.

Live Supabase verification requires NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, anonymous sign-ins enabled, and all migrations applied. See [anonymous authentication setup](anonymous-auth.md) for release order and checks. The authentication browser suite runs the real SDK against a local protocol fixture; ownership SQL can run against a disposable database. These checks do not replace live Supabase verification.

## Teammate summary

- **29 intended fields, all represented; 30 actual profile inputs / 23 top-level keys:** 8 trip fields + 8 scores + 1 favourite-selection group + 6 travel-style fields + 7 practical fields. The extra 30th input is manual favourites, not one of the numbered 29. There is also one optional, non-persisted preset shortcut. Technical IDs, draft metadata and calculated duration are not counted as inputs.
- **Current contract: 26 required nonempty values** (the intended field list makes fields 5–8 optional): destinations, both dates, traveller count, companions, both endpoints, transport, all eight scores, three favourites as one group, five style selections and four practical selections. Of these, 20 have valid frontend defaults. The six groups that require explicit completion on a new draft are destinations, departure date, return date, starting location, ending location and three favourites (which can be filled by a preset).
- **4 optional text inputs:** additional travel instructions (`styleNotes`), previously visited places, activities to avoid and additional practical instructions. They are sent as strings even when empty. The optional preset name is not a fifth saved note or profile value.
- **Future AI receives:** where/when/how many/with whom, route endpoints and transport, eight independent interest weights and explicit priorities, preferred pace/intensity/schedule/flexibility, spending/stay preferences, travel/walking tolerance, history, exclusions and both kinds of instructions.
- **Store:** the full questionnaire in Form.json and its SQL-derived relational rows, with verified user_id, an internal replaceable Form ID and Form insertion timestamps. Keep arrays and JSONB structured, retain original free text, and derive duration/rankings when needed. No AI inference or itinerary exists in this stage.
