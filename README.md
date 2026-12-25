# Veridex

**Property records you can trust, with a reason behind every value.**

Veridex is a property data intelligence platform. It takes conflicting, incomplete listing data from several sources and builds one trusted record per home. It fixes what it can prove, sends real disagreements to a person, and scores every home from 0 to 100 so a team knows what it can rely on.

[![CI](https://github.com/sabaneriddhi/veridex/actions/workflows/ci.yml/badge.svg)](https://github.com/sabaneriddhi/veridex/actions/workflows/ci.yml)

**[Live app](https://veridex-green-pi.vercel.app)** · **[Video walkthrough](https://youtu.be/VjSPl4j-A5A)** · **[Decision log](docs/DECISION_LOG.md)**

![The Veridex property map, showing Houston homes colored by trust score beside the details of one home](docs/images/map.webp)

## Contents

- [The problem](#the-problem)
- [What Veridex does](#what-veridex-does)
- [Product preview](#product-preview)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [How values and scores are decided](#how-values-and-scores-are-decided)
- [Ask Veridex](#ask-veridex)
- [Security and privacy](#security-and-privacy)
- [Database and migrations](#database-and-migrations)
- [Getting started](#getting-started)
- [Testing](#testing)
- [Engineering decisions](#engineering-decisions)
- [Known limitations](#known-limitations)

## The problem

The same house arrives from five sources with different prices, misspelled cities and missing ZIP codes. Nobody trusts the data, so every team keeps its own spreadsheet. A wrong price or a merged apartment is worse than a visible gap, because nobody knows to question it.

Veridex works on one principle: **never present a guess as a fact.** Every correction shows the original value, the new value and the reason. Anything uncertain waits for a person.

On the included sample file, that looks like this:

| 187 records from five sources | Result |
| --- | --- |
| Homes they describe | 120, of which 30 appear more than once |
| Problems found | 356 |
| Records fixed automatically | 116 |
| Records already clean | 11 |
| Records that need a decision | 60 |

## What Veridex does

- **Cleans and checks CSV files.** Standardizes addresses, cities, ZIPs, numbers and dates, and flags values that are missing or not believable. A preview shows every change before anything is saved.
- **Builds one record per home.** Combines duplicates by address, within a file and across saved files, and chooses values with fixed, explainable rules.
- **Sends conflicts to a person.** The review screen puts the competing values side by side. Every decision is kept in an audit history and can be reopened.
- **Scores trust.** Each home gets a score out of 100 with a reason for every point lost. Sources and imports are scored too.
- **Maps the portfolio.** Shows homes by ZIP or city, colored by trust score, with filters for score, city and unresolved issues.
- **Answers questions.** Ask Veridex, a read-only assistant, answers from the saved records and links to the homes it names.
- **Exports and undoes.** Downloads trusted homes as CSV, and rolls back a bad import without deleting its history.

**To try it,** open the [live app](https://veridex-green-pi.vercel.app) and choose **Try the sample file**. Checking files and reading saved data is open to everyone. Saving, deciding and rolling back need the team passcode.

## Product preview

These are screenshots of the running application with the synthetic sample data.

### Every import, explained

What was found, what was fixed, and what still needs a person.

![A saved import with 187 records describing 120 homes: 60 need a decision, 116 were fixed automatically and 11 were already clean](docs/images/import.webp)

### A trust score that adds up

Each deduction has a reason, and together they always equal the points lost.

![A home scoring 80 out of 100, with deductions for a missing bedroom count and an implausible square footage](docs/images/trust-score.webp)

### Conflicts settled side by side

Why the question was raised, what each source says, and one click to decide.

![The review screen comparing two prices for one home, with the sources behind each](docs/images/review.webp)

### Data quality by source

Which sources are complete, accurate and consistent, and which cause the most work.

![The data quality dashboard comparing five sources by trust score, completeness and record count](docs/images/quality.webp)

### Ask Veridex

Plain questions, answered from saved records. This is a real answer from the live app.

![Ask Veridex answering which source is the least reliable, beside the data quality dashboard](docs/images/ask-veridex.webp)

## Technology stack

| Area | Technology |
| --- | --- |
| Application | Next.js 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS 4, Geist typeface |
| Database | PostgreSQL on Neon, plain SQL migrations, `pg` driver without an ORM |
| Data processing | Rules engine written for this project, Papa Parse for reading CSV |
| Map | MapLibre GL with OpenFreeMap tiles, US Census positions |
| Assistant | Google Gemini through the official `@google/genai` SDK |
| Quality | Vitest, ESLint, GitHub Actions with a real Postgres service |
| Hosting | Vercel, deployed from `main` |

## Architecture

```mermaid
flowchart TB
    browser["Browser"]
    tiles["OpenFreeMap<br/>background map tiles"]

    subgraph vercel["Next.js on Vercel"]
        pages["Pages<br/>import, review, map, quality"]
        reads["Read-only routes<br/>preview, export, ask"]
        writes["Routes that store data<br/>save, decide, roll back"]
        access["Passcode check"]
        engine["Rules engine<br/>cleaning, matching, trust, scores"]
    end

    gemini["Google Gemini<br/>three read-only lookups"]
    db[("Postgres on Neon<br/>originals, issues, decisions, audit")]

    browser --> tiles
    browser --> pages
    browser --> reads
    browser --> writes
    writes --> access
    pages --> engine
    reads --> engine
    access --> engine
    reads <-->|ask| gemini
    engine <-->|"through src/db"| db
```

- **The rules engine is separate from everything else.** It is plain functions with no database or interface code: `src/db` loads and saves the records it works on. It can be tested alone, and the pages, the export and the assistant all give the same answer.
- **Trusted records and scores are worked out when they are shown.** Only originals, findings and decisions are stored, so a derived value cannot fall out of step with them, and rolling back an import undoes its effects.
- **A file is analyzed again when it is saved.** The server never relies on a result sent by the browser, and a file is saved completely or not at all.

<details>
<summary><strong>Source map: what each file does</strong></summary>

| Path | What it does |
| --- | --- |
| **Rules engine** | |
| `src/engine/parse.ts` | Reads the CSV and maps column names |
| `src/engine/normalize.ts` | Standardizes addresses, cities, ZIPs, numbers and dates |
| `src/engine/validate.ts` | Checks one record on its own |
| `src/engine/match.ts` | Finds duplicates and compares records of the same home |
| `src/engine/geography.ts` | Checks cities and ZIPs against a list of real US places |
| `src/engine/analyze.ts` | Runs the steps in order and builds the preview |
| `src/engine/trust.ts` | Chooses the trusted value for each home, or asks a person |
| `src/engine/score.ts` | Works out each home's trust score, with a reason for every point lost |
| `src/engine/quality.ts` | Measures sources and imports, and works out their trust scores |
| `src/engine/saved-homes.ts` | Lists every saved home once, across imports |
| `src/engine/map.ts` | Places homes on the map, and groups the ones too close to tell apart |
| `src/engine/ask.ts` | What Ask Veridex may know, and the lookups it can make |
| `src/engine/export.ts` | Writes homes as CSV |
| `src/engine/decision.ts` | Checks a value typed by a reviewer |
| `src/engine/rules.ts` | Every threshold and weight, in one place |
| **Pages and API** | |
| `src/app/imports/[id]` | A saved import, and its review screen under `/review` |
| `src/app/map`, `src/app/quality` | The property map and the data quality dashboard |
| `src/app/api/imports/preview` | Checks an uploaded file without saving it |
| `src/app/api/imports` | Checks an uploaded file again and saves it |
| `src/app/api/imports/[id]` | Saves decisions, rolls back an import, and exports CSV |
| `src/app/api/ask` | Answers a question |
| `src/app/api/session` | Unlocks and locks a browser |
| `src/app/api/health` | Reports the running commit, database status and schema version |
| `src/components` | The interface |
| **Server and data** | |
| `src/server/access.ts` | The passcode, sessions, and the check routes that store data go through |
| `src/server/gemini.ts` | Talks to Gemini, and turns its errors into ones a reader can act on |
| `src/server/places.ts` | Looks up ZIP and city centers in `data/geo` |
| `src/db/imports.ts` | Saves an import in one transaction, and reads it back |
| `src/db/decisions.ts` | Saves decisions, and reads their history |
| `src/db/rollback.ts` | Rolls back an import, and asks about conflicts it leaves behind |
| `src/db/quality.ts` | Loads saved imports for the map, the dashboard and the assistant |
| `migrations` | Database schema, as plain SQL |
| `scripts/migrate.mjs` | Applies new migrations, once each |
| `scripts/build-geo.mjs` | Makes `data/geo` from free US Census files |

</details>

## How values and scores are decided

### One record per home

Records with the same address, city and state are combined, including records from other saved files. The originals are never changed.

| What the records say | What Veridex does |
| --- | --- |
| Every record that lists a value agrees | Trusts it |
| Prices disagree | Asks a person, and says if most sources support one price |
| Physical details disagree (ZIP, type, beds, baths, sizes, year built) | Asks a person, because they may be separate units. Details that only some of the records list are held back too |
| Status, dates or estimates differ | Trusts the most recent listing. Asks a person if nothing shows which is most recent |
| The address may belong to another home | Asks a person |

Exact copies and rejected rows are not used as evidence. When a file is saved, anything in it that contradicts an earlier import goes to review. One decision settles a question for the whole home, and it is asked again only if a later file brings a value nobody has seen.

### Property trust score

Every home starts at 100. The deductions always add up to the difference:

| Part | Most it can lose | What costs points |
| --- | --- | --- |
| Completeness | 40 | A needed value is not known: 16 for the price, 4 for any other |
| Agreement | 30 | Records disagree and nobody has settled it: 25 for the price, 10 for any other value |
| Open questions | 15 | Another question is waiting for a person: 10 if it is about which home this is, 5 otherwise |
| Source reliability | 15 | The average rating of its sources in this file: none at 100, all 15 at 50 or below, and 7 if none has enough records to be rated |

90 or more is **High**, 70 to 89 is **Fair**, and below 70 is **Low**.

### Source trust score

Sources and imports are scored on the data as it arrived, so fixing a source's mistakes does not make it look reliable. The weights are completeness 30, records without errors 30, homes not in dispute 25, and not listing the same home twice 15. A source needs at least 10 records to get a score.

### Map positions

The files have no coordinates, and Veridex does not guess any. A home is shown at the official Census center of its ZIP, or of its city if the ZIP is unknown or only serves PO boxes. A home with neither is listed below the map with the reason.

## Ask Veridex

The assistant answers questions about homes, trust scores, sources and review decisions, and remembers the conversation until the page is reloaded. On an import it answers from that import, and elsewhere from all saved ones.

1. The server loads the saved imports and works out homes, scores and source metrics with the same code as the pages.
2. Gemini receives the totals, the scoring rules and three lookups: find homes, open one home, and list review decisions.
3. The lookups search that copy in memory. None of them can write, and Gemini has no access to the database, so the assistant is read-only whatever it is asked.

**Models and fallback.** Questions go to `gemini-3.8-flash`. If it is over its quota, unavailable, too slow or fails in another way, the question is tried once more with `gemini-3.5-flash-lite`. There is no second attempt when Google rejects the API key or the first model returns an empty answer, because another model would not help. Each request can take up to 25 seconds, and the two models share a limit of 50.

A missing or rejected key, a used-up daily quota, a busy minute and an outage each show their own message. The rest of the site does not depend on the assistant.

## Security and privacy

- **Writing needs a passcode.** Every route that stores data checks for a session first, and a test fails if a new one is added without that check. The passcode is compared in constant time. The session is a signed cookie that lasts 12 hours and that page scripts cannot read.
- **It fails closed.** If `VERIDEX_PASSCODE` is missing or under 16 characters, the site is read-only. Vercel preview deployments have no passcode, because they use the live database.
- **Guessing is slowed down.** Ten wrong passcodes from one address are followed by a wait of up to ten minutes. Each server counts on its own, so a long random passcode is the real protection.
- **Public pages hide details.** Until the site is unlocked, the map and the assistant leave out addresses, prices and other details of single homes, and the dashboard hides file names. A saved import opens for anyone who has its unlisted link.
- **The assistant is given only what the reader may see.** Hidden values are removed before Gemini is called, not kept back by instructions. Reviewers' and uploaders' names, review notes and original files are never sent.
- **Uploaded text is treated as data.** In exports, text that starts like a formula is escaped so a spreadsheet does not run it. The assistant's answers cannot add HTML or links to the page.
- **Secrets stay on the server.** They are read from environment variables, and logs record error codes rather than messages that could name a host or hold a key.

> [!IMPORTANT]
> On Gemini's free tier, Google may use what it is sent to improve its products, and people may read it. The repository contains only synthetic listings. Use a paid key before saving real listings that should stay private.

## Database and migrations

| Table | Holds |
| --- | --- |
| `imports` | Each uploaded file, byte for byte |
| `source_records` | Each row exactly as it arrived |
| `homes` | One entry per physical home, matched by address |
| `normalized_records` | The cleaned version of each row |
| `issues` | Every problem found and what was done about it |
| `review_decisions` | What people decided; the latest decision counts |
| `audit_events` | Who changed what, from what, to what, and why |

`review_queue` is a view of the issues still waiting for a person. Database triggers block edits and deletes of originals and history, and write the audit trail.

### Running migrations

Migrations are run by hand and never by a deployment. Each one runs in its own transaction, destructive statements are refused, and a migration that was changed after it was applied is rejected. Nothing happens unless `--target` names the database the command is connected to. The target is the Neon endpoint ID, which starts with `ep-`. It is not a secret, but a connection string is.

**Development** uses the database in `.env.local`:

```bash
npm run db:migrate -- --target <development endpoint ID>
```

**Production** is migrated before the code that needs it is pushed, so the version that is live must keep working with the new schema.

1. Apply the migration to development, and run the tests.
2. In the Neon console, open the production branch. Note its endpoint ID, and copy its direct connection string, not the pooled one.
3. Run these one at a time. The first waits for you to paste the connection string and press Enter, and does not show it or save it in your shell history:

   ```bash
   read -rs DATABASE_URL_UNPOOLED && export DATABASE_URL_UNPOOLED
   ```

   ```bash
   npm run db:migrate
   ```

4. Without a target, that second command changes nothing and prints the endpoint ID it would use. Check that it is the production one, then apply the migration and clear the connection string:

   ```bash
   npm run db:migrate -- --target <production endpoint ID>
   unset DATABASE_URL_UNPOOLED
   ```

5. Check that `schema` in `/api/health` on the live site shows the new migration, then push the code.

Do not use `vercel env run` or `vercel env pull` for this. The production database variables are marked sensitive, so Vercel does not give them to the command line, and in this folder the development values in `.env.local` would be used instead.

## Getting started

Needs Node 22 or newer.

```bash
git clone https://github.com/sabaneriddhi/veridex.git
cd veridex
npm install
npm run dev
```

Open http://localhost:3000. Checking and previewing a file works without any setup. The rest uses these variables, in a `.env.local` file that git ignores:

| Name | Used for |
| --- | --- |
| `DATABASE_URL` | The app (pooled connection) |
| `DATABASE_URL_UNPOOLED` | Database migrations (direct connection) |
| `VERIDEX_PASSCODE` | Unlocks saving and decisions, at least 16 characters: `openssl rand -base64 24` |
| `GEMINI_API_KEY` | Ask Veridex (optional), from [Google AI Studio](https://aistudio.google.com/apikey) |

Copy `.env.example` to `.env.local`, fill in any Postgres database, and apply the migrations as described above. `npm run db:check` then prints variable names and whether the connection works, never the values.

On Vercel, set the same names in **Settings → Environment Variables**. A changed value only applies to deployments made after it, so redeploy. Changing the passcode signs everyone out.

**File format.** Files need address, city, state and price columns. Common alternative names such as "Zip Code" or "Bedrooms" are recognized. The limit is 3,000 records or 2 MB.

## Testing

```bash
npm test
npm run lint
npm run typecheck
```

There are 423 automated tests. CI runs all of them, with lint, type checks and a production build, on every push to `main`.

- **Rules engine.** Cleaning rules, duplicate matching, apartment units, shifted and malformed rows, and unreadable files.
- **An answer key.** Every value the engine keeps from the messy sample is compared with the clean version of the same data, leaving out disputed prices, and no mismatch is allowed.
- **Data it has never seen.** Tests invent files from real US cities, corrupt them, and check that nothing untrue is trusted and no two homes are merged. Run more with `UNSEEN_SEEDS=300 npx vitest run src/engine/unseen.test.ts`.
- **Real Postgres.** Files are saved through the real endpoint. The tests check that every value reads back unchanged, that a failed save leaves nothing behind, and that a file sent twice is stored once.
- **The assistant.** The real SDK runs against a local stand-in for Google, covering lookups, fallback, quota limits, bad keys, outages, and what is hidden before unlocking. The wording of real Gemini answers is not tested automatically.

The database tests are skipped without a local Postgres, and refuse to run against anything but `localhost`:

```bash
docker run --rm -d -p 5433:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17
TEST_DATABASE_URL=postgresql://postgres@localhost:5433/postgres npm test
```

`data/` holds the synthetic files. `messy-properties.csv` is the sample to clean. `properties.csv` is only the answer key in tests, and never an input to the rules.

## Engineering decisions

The [decision log](docs/DECISION_LOG.md) records the options considered for each choice. The ones that shaped Veridex most:

| Decision | Why |
| --- | --- |
| Never choose between two prices, even when most sources agree | Price matters most, and a majority of careless sources is not evidence |
| Work out trusted records when they are shown, instead of storing them | A stored copy can fall out of step with the records behind it |
| Let Postgres protect originals and write the audit trail | Application code can forget to write an audit entry. A trigger cannot |
| Run migrations by hand, naming the target database | An ordinary push should never be able to change live data |
| Score with visible deductions, not a model's rating | Anyone can check the sum by hand and see what to fix |
| Place homes at Census ZIP or city centers | An invented position would look like a fact |
| Give the assistant fixed lookups, not database access | It cannot write, and it cannot disagree with the pages |

The [AI log](docs/AI_LOG.md) describes how AI tools were used, where they were wrong, and how the work was checked.

## Known limitations

**Trust and matching**

- A home's trust score says how complete, consistent and settled its record is, not that it is true. One tidy record that nothing contradicts scores high, even if it is wrong.
- A believable wrong number is noticed only if another record of the home disagrees.
- The points and weights in both trust scores are a judgment call. They live in `src/engine/rules.ts`.
- City and ZIP checks use the open-source `zipcodes` list, which has gaps. A ZIP or city it does not know is accepted, not flagged.
- "10A Oak St" and "10 Oak St Unit A" are treated as two homes, and nothing asks whether they are one.
- A property at the same address with different details is sent to a person, because it may be a separate unit.
- An unquoted comma shifts a row's values. Rows with the wrong number of columns are rejected, but if a value is also missing the count can look right, and only the checks on each value can catch it.

**Review and imports**

- Everyone shares one passcode and there are no accounts, so names on imports and decisions are taken on trust.
- The review screen can confirm a doubtful address, but cannot change one or merge two homes. Correct the file and import it again.
- A corrected copy of a saved file counts as a second file, so its corrections are reported as conflicts with the first, until the first is rolled back.
- A decision applies to that home in every import, but belongs to the import it was made in. Rolling that import back can bring the question back in another one. A rollback cannot be undone, though the same file can be imported again.
- An import keeps the address format of the version that saved it. Imports saved before direction words were shortened do not match "10 North Oak St" with "10 N Oak St" in newer files, until they are rolled back and imported again.

**Map, dashboard and assistant**

- The map is only as exact as a ZIP or a city. Homes that share one share a marker.
- The map's background comes from OpenFreeMap, a free service with no uptime promise. Without it, the markers and the table of cities still work. It sees which area a visitor looks at, but is never sent an address or a score.
- The map, the dashboard and the assistant cover the newest imports, up to 10,000 records. The map and the dashboard say when older ones are left out.
- Ask Veridex can still word something wrongly, so check an answer against the page it links to. All visitors share one daily quota on the free tier.

**Interface and export**

- Layouts were checked in Chrome's phone and tablet emulation, from 320 pixels wide, with touch input. They have not been tried on a real iPhone or Android phone.
- Excel drops the first zero of ZIP codes such as 01234 when it opens a CSV directly. The file itself is correct: import it as text to keep them.
