# Veridex

Helps a property team turn messy listing data from several sources into records they can trust, with a reason for every change.

**Live URL:** https://veridex-green-pi.vercel.app
**Video Walkthrough:** https://youtu.be/VjSPl4j-A5A
**Track:** 3, Messy Property Data

## The problem

The same house arrives from five sources with different prices, misspelled cities and missing ZIP codes. Nobody trusts the data, so every team keeps its own spreadsheet. Veridex fixes what it can prove, and sends everything else to a person to decide.

## Status

Built in milestones. Each one is tested before the next starts.

- [x] Project setup, health check, tests, CI and first deployment
- [x] Rules engine: normalize, validate, match, and fill gaps from duplicates
- [x] CSV upload and preview
- [x] Database schema with protected originals and automatic audit history
- [x] Saved imports, with every original row kept and linked to its import
- [x] One trusted record per home, with uncertain conflicts sent to review
- [x] Data quality dashboard by source and import
- [x] Property map, colored by trust score
- [x] Review screen and decision history
- [x] Import rollback
- [x] CSV export of trusted records
- [x] Unseen-data tests
- [x] Mobile check
- [x] Ask Veridex, a read-only assistant

## Try it

Open the live URL and choose **Try the sample file**, or upload your own CSV. The preview shows what was fixed, what was filled from a duplicate, and what a person still has to decide. Open any record to see each change and the reason for it.

Anyone can check files and read saved imports. Saving and deciding need the team passcode.

Nothing is saved until you unlock the page, enter your name and choose **Save import**. The saved import has its own link, and saving the same file again leads back to it. There are no accounts, so names are not checked, and anyone with the link can read the import. Do not save files with private data.

Every file shows its **quality by source**, saved or not: record counts, completeness, errors, duplicates, unresolved conflicts and a trust score. **Data quality** at the top of the site compares sources and imports across all saved files. File names appear there only after unlocking, because import links are not listed in public. The page explains how the score is worked out, and its weights are in `src/engine/rules.ts`.

On a saved import, choose **Review** to settle what the rules could not. Each question shows why it was flagged, the values side by side, and what every record says. Approve a value, enter another, or leave it unknown. Any decision can be reopened, and the history keeps every step.

Every home has a **trust score** out of 100. It starts at 100, and the list of deductions always adds up to the difference:

| Part | Most it can lose | What costs points |
| --- | --- | --- |
| Completeness | 40 | A needed value is not known: 16 for the price, 4 for any other |
| Agreement | 30 | Records disagree and nobody has settled it: 25 for the price, 10 for any other value |
| Open questions | 15 | Another question is waiting for a person: 10 if it is about which home this is, 5 otherwise |
| Source reliability | 15 | The average rating of its sources in this file: none at 100, all 15 at 50 or below, and 7 if none has enough records to be rated |

Answering a question gives its points back. The score is worked out when a page opens and is never stored.

**Map** at the top of the site shows every saved home, colored by its trust score. Filter by score, by city or to unresolved homes only. Choose a marker to see the homes there, their scores and what is still unresolved. The files have no coordinates, and Veridex does not guess any: a home is shown at the official center of its ZIP, or of its city if the ZIP is unknown or only serves PO boxes. A home with neither is listed below the map with the reason. Addresses appear on this map only after unlocking. **See on a map** on a saved import shows just that import, with addresses, to anyone who has its link.

A saved import offers two CSV downloads: its trusted homes, or all of its homes with undecided values left blank and named in the last column. Both include reviewers' corrections and leave out anything from rolled back files.

**Ask Veridex**, at the bottom right of every page, answers questions about homes, trust scores, sources and review decisions, and remembers the conversation until the page is reloaded. On an import it answers from that import, and elsewhere from all saved ones. It follows the same privacy rule as the map: until the site is unlocked, it is not given addresses, prices or other details of single homes. Under an answer are links to the homes it names, so it can be checked. It cannot change anything.

A wrong or outdated file can be rolled back from its page, with a name and a reason. Its values stop counting everywhere, but the file, its records and its decisions are kept. A rollback cannot be undone, though the same file can be imported again.

Files need address, city, state and price columns. Common alternative names such as "Zip Code" or "Bedrooms" are recognized. The limit is 3,000 records or 2 MB.

## Architecture

Next.js and TypeScript, hosted on Vercel, with a Postgres database on Neon. The rules engine is plain functions with no database or UI code, so it can be tested alone.

| Path | What it does |
| --- | --- |
| `src/engine/parse.ts` | Reads the CSV and maps column names |
| `src/engine/normalize.ts` | Standardizes addresses, cities, ZIPs, numbers and dates |
| `src/engine/validate.ts` | Checks one record on its own |
| `src/engine/match.ts` | Finds duplicates and compares records of the same home |
| `src/engine/geography.ts` | Checks cities and ZIPs against a list of real US places |
| `src/engine/trust.ts` | Chooses the trusted value for each home, or asks a person |
| `src/engine/quality.ts` | Measures sources and imports, and works out trust scores |
| `src/engine/score.ts` | Works out each home's trust score, with a reason for every point lost |
| `src/engine/map.ts` | Places homes on the map, and groups the ones too close to tell apart |
| `src/engine/export.ts` | Writes homes as CSV |
| `src/engine/decision.ts` | Checks a value typed by a reviewer |
| `src/engine/rules.ts` | Every threshold, in one place |
| `src/engine/analyze.ts` | Runs the steps in order and builds the preview |
| `src/app/api/imports/preview` | Checks an uploaded file without saving it |
| `src/app/api/imports` | Checks an uploaded file again and saves it |
| `src/app/imports/[id]` | A saved import, read from the database |
| `src/server/access.ts` | The passcode, sessions, and the check every write goes through |
| `src/app/api/session` | Unlocks and locks a browser |
| `src/app/imports/[id]/review` | The review screen |
| `src/app/api/imports/[id]/decisions` | Saves a reviewer's decision |
| `src/app/api/imports/[id]/rollback` | Rolls back an import |
| `src/app/quality` | The data quality page |
| `src/db/quality.ts` | Loads saved imports for it |
| `src/app/map` | The property map |
| `src/server/places.ts` | Looks up ZIP and city centers in `data/geo` |
| `scripts/build-geo.mjs` | Makes `data/geo` from free US Census files |
| `src/app/api/imports/[id]/export` | Downloads an import's homes as CSV |
| `src/engine/ask.ts` | What Ask Veridex may know, and the lookups it can make |
| `src/server/gemini.ts` | Talks to Gemini, and turns its errors into ones a reader can act on |
| `src/app/api/ask` | Answers a question |
| `src/components/ask-veridex.tsx` | The chat |
| `src/db/rollback.ts` | Rolls back an import, and asks about conflicts it leaves behind |
| `src/db/decisions.ts` | Saves decisions, and reads their history |
| `src/db/imports.ts` | Saves an import in one transaction, and reads it back |
| `migrations` | Database schema, as plain SQL |
| `scripts/migrate.mjs` | Applies new migrations, once each |
| `src/components` | Upload and preview screens |

### One record per home

Records with the same address, city and state are combined, including records from other saved files. The original records are never changed: the trusted record is worked out from them each time it is shown.

| What the records say | What Veridex does |
| --- | --- |
| Every record that lists a value agrees | Trusts it |
| Prices disagree | Asks a person, and says if most sources support one price |
| Physical details disagree (ZIP, type, beds, baths, sizes, year built) | Asks a person, because they may be separate units. Details that only some of the records list are held back too |
| Status, dates or estimates differ | Trusts the most recent listing. Asks a person if nothing shows which is most recent |
| The address may belong to another home | Asks a person |

Exact copies and rejected rows are not used. When a file is saved, anything in it that contradicts an earlier import is added to `review_queue`. One decision settles a question for the whole home. It is asked again only if a later file brings a value nobody has seen.

### Passcode

One shared passcode, `VERIDEX_PASSCODE`, protects every route that writes. It is read from the environment and never sent to the browser. The right passcode gives a signed cookie that lasts 12 hours and that page scripts cannot read.

- If the passcode is missing or under 16 characters, the site is read-only. Vercel preview deployments have none, because they share the live database.
- To change it, update the variable in Vercel (**Settings → Environment Variables**) and redeploy. Everyone is signed out.
- Ten wrong guesses from one address are followed by a ten-minute wait. Each server counts on its own, so a long random passcode is what keeps the site safe: `openssl rand -base64 24`.

### Ask Veridex

Answers come from Google's `gemini-3.8-flash`, through the official `@google/genai` SDK. If it is busy or out of quota, `gemini-3.5-flash-lite` is tried once. Both can be used free of charge.

1. The server loads the saved imports and works out homes, scores and source metrics with the same code as the pages.
2. Gemini gets the totals, the scoring rules from `src/engine/rules.ts`, and three lookups: find homes, open one home, and list review decisions.
3. The lookups search that copy in memory. There is no lookup that writes, and Gemini has no access to the database, so the chat is read-only whatever it is asked.

The key, `GEMINI_API_KEY`, is read only on the server. To set it up, create a key at https://aistudio.google.com/apikey, then:

- **Locally:** add the line `GEMINI_API_KEY=` followed by the key to `.env.local`, and restart `npm run dev`.
- **On Vercel:** in **Settings → Environment Variables**, put `GEMINI_API_KEY` in the name box and the key itself in the value box, for Production, as a sensitive variable. Then redeploy.

If the chat says it is not set up correctly, Google refused the key. The log in Vercel says why, without showing the key.

Without a key, the chat says it is not set up, and everything else works.

On the free tier, Google may use what is sent to improve its products, and people may read it. Reviewers' and uploaders' names, review notes and original files are never sent. Addresses and prices are, once the reader may see them, so use a paid key before saving real listings that should stay private.

### Database

| Table | Holds |
| --- | --- |
| `imports` | Each uploaded file, byte for byte |
| `source_records` | Each row exactly as it arrived |
| `homes` | One entry per physical home, matched by address |
| `normalized_records` | The cleaned version of each row |
| `issues` | Every problem found and what was done about it |
| `review_decisions` | What people decided; the latest decision counts |
| `audit_events` | Who changed what, from what, to what, and why |

`review_queue` is a view of the issues still waiting for a person. Triggers block edits and deletes of originals and history, and write the audit trail. Each migration runs in its own transaction, and destructive statements are refused.

#### Running migrations

Migrations are run by hand and never by a deployment. The command changes nothing unless `--target` names the database it is connected to. The target is the Neon endpoint ID, which starts with `ep-`. It is not a secret, but a connection string is, so never paste one into a command.

**Development** uses the database in `.env.local`:

```bash
npm run db:migrate -- --target <development endpoint ID>
```

**Production** comes first when a release needs a new migration, before the code is pushed to `main`. The version that is live must keep working with the new schema until then.

1. Apply the migration to development, and run the tests.
2. See which database the production settings point to. Without a target, this only prints the endpoint ID and stops:

   ```bash
   npx vercel env run -e production -- npm run db:migrate
   ```

3. In the Neon console, check that this ID belongs to the production branch.
4. Apply it:

   ```bash
   npx vercel env run -e production -- npm run db:migrate -- --target <production endpoint ID>
   ```

5. Check that `schema` in `/api/health` on the live site shows the new migration, then push the code.

`vercel env run` gives the credentials to that one command, without showing them or saving them to a file. Do not use `vercel env pull` for production: it would replace the development settings in `.env.local`, and later commands would use the live database.

## Running locally

Needs Node 22 or newer.

```bash
git clone https://github.com/sabaneriddhi/veridex.git
cd veridex
npm install
npm run dev
```

Open http://localhost:3000. Uploading and previewing a file works without a database.

To connect the database, you need these variables in `.env.local`, which git ignores:

| Name | Used for |
| --- | --- |
| `DATABASE_URL` | The app (pooled connection) |
| `DATABASE_URL_UNPOOLED` | Database migrations (direct connection) |
| `VERIDEX_PASSCODE` | Unlocks saving and decisions (at least 16 characters) |
| `GEMINI_API_KEY` | Ask Veridex (optional) |

With access to the Vercel project, run:

```bash
npx vercel link
npx vercel env pull .env.local
npm run db:check
```

Otherwise, copy `.env.example` to `.env.local` and use any Postgres database. `db:check` prints variable names and whether the connection works, never the values. `/api/health` reports the same for a deployment.

## Tests

```bash
npm test
npm run lint
npm run typecheck
```

The database tests need a local Postgres and are skipped without one. They refuse to run against anything but `localhost`:

```bash
docker run --rm -d -p 5433:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17
TEST_DATABASE_URL=postgresql://postgres@localhost:5433/postgres npm test
```

The database tests save files through the real endpoint and check that every value reads back unchanged, that a failed save leaves nothing behind, and that a file sent twice is stored once.

The other tests cover each cleaning rule, duplicate matching, apartment units, shifted and malformed rows, unreadable files, and both challenge files. One test compares every value the engine keeps with the clean file, leaving out disputed prices, and expects no mismatches.

`src/engine/unseen.test.ts` covers data unlike the sample: unusual addresses and places, malformed files, ambiguous dates and very repetitive files. It also invents files from real US cities, corrupts them, and checks that nothing untrue is trusted and no two homes are merged. Run more of them with `UNSEEN_SEEDS=300 npx vitest run src/engine/unseen.test.ts`.

## Data

`data/` holds the synthetic files supplied with the challenge. `messy-properties.csv` is the import to clean. `properties.csv` is used only as an answer key in tests, never as an input to the cleaning rules.

## Known limitations

- City and ZIP checks use the open-source `zipcodes` list, which has gaps. A ZIP or city it does not know is accepted, not flagged.
- An unquoted comma shifts a row's values. Rows with the wrong number of columns are rejected, but if a value is also missing the count can look right, and only the checks on each value can catch it.
- Everyone shares one passcode, so names on imports and decisions are taken on trust. A false file could put a home's values in doubt for everyone, until that import is rolled back.
- A believable wrong number is noticed only if another record of the home disagrees.
- "10A Oak St" and "10 Oak St Unit A" are treated as two homes, and nothing asks whether they are one.
- An import keeps the address format of the version that saved it. Direction words were not shortened until December 25, so "10 North Oak St" in an older import is not matched with "10 N Oak St" in a newer file. Roll the old one back and import it again.
- A home's trust score says how complete, consistent and settled its record is, not that it is true. One tidy record that nothing contradicts scores high, even if it is wrong.
- The points in both trust scores are a judgment call, and live in `src/engine/rules.ts`. A source's score measures how clean and consistent a source's data is, not whether it is true: a source that is wrong alone and neatly formatted still scores well.
- Ask Veridex can still word something wrongly, so check an answer against the page it links to. The free tier has a daily limit shared by all visitors, and one visitor can use up a good part of it.
- The map is only as exact as a ZIP or a city. Homes that share one share a marker.
- The map's background comes from OpenFreeMap, a free service with no key and no uptime promise. Without it, the markers and the table of cities still work. It sees which area a visitor looks at, but is never sent an address or a score.
- The map and the data quality page cover the newest imports, up to 10,000 records, and says when older ones are left out.
- Layouts were checked in Chrome's phone and tablet emulation, from 320 pixels wide, with touch input. They have not been tried on a real iPhone or Android phone.
- A decision applies to that home in every import.
- The review screen can confirm a doubtful address, but cannot change one or merge two homes. Correct the file and import it again.
- A corrected copy of a saved file counts as a second file, so its corrections are reported as conflicts with the first, until the first is rolled back.
- Excel drops the first zero of ZIP codes such as 01234 when it opens a CSV directly. The file itself is correct: import it as text to keep them.
- In an export, text that starts like a formula gets a leading apostrophe, so a spreadsheet does not run it.
- Decisions belong to the import they were made in. Rolling it back can bring a question back in another import.
- A property at the same address with different details is sent to a person, because it may be a separate unit.

## More

- [Decision log](docs/DECISION_LOG.md)
- [AI log](docs/AI_LOG.md)
