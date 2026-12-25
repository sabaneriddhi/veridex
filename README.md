# Veridex

Helps a property team turn messy listing data from several sources into records they can trust, with a reason for every change.

**Live URL:** https://veridex-green-pi.vercel.app
**Track:** 3, Messy Property Data
**Video walkthrough:** not recorded yet

## The problem

The same house arrives from five sources with different prices, misspelled cities and missing ZIP codes. Nobody trusts the data, so every team keeps its own spreadsheet. Veridex fixes what it can prove, and sends everything else to a person to decide.

## Status

Built in milestones. Each one is tested before the next starts.

- [x] Project setup, health check, tests, CI and first deployment
- [x] Rules engine: normalize, validate, match, and fill gaps from duplicates
- [x] CSV upload and preview (nothing is saved yet)
- [x] Database schema with protected originals and automatic audit history
- [ ] Saved imports, and one trusted record per home
- [ ] Results screen with quality by source
- [ ] Review queue and record history
- [ ] Export and import rollback
- [ ] Mobile check and unseen-data tests

## Try it

Open the live URL and choose **Try the sample file**, or upload your own CSV. The preview shows what was fixed, what was filled from a duplicate, and what a person still has to decide. Open any record to see each change and the reason for it.

Files need address, city, state and price columns. Common alternative names such as "Zip Code" or "Bedrooms" are recognized. The limit is 3,000 records or 2 MB.

## Architecture

Next.js and TypeScript, hosted on Vercel, with Postgres on Neon planned. The rules engine is plain functions with no database or UI code, so it can be tested alone.

| Path | What it does |
| --- | --- |
| `src/engine/parse.ts` | Reads the CSV and maps column names |
| `src/engine/normalize.ts` | Standardizes addresses, cities, ZIPs, numbers and dates |
| `src/engine/validate.ts` | Checks one record on its own |
| `src/engine/match.ts` | Finds duplicates and compares records of the same home |
| `src/engine/geography.ts` | Checks cities and ZIPs against a list of real US places |
| `src/engine/rules.ts` | Every threshold, in one place |
| `src/engine/analyze.ts` | Runs the steps in order and builds the preview |
| `src/app/api/imports/preview` | Upload endpoint |
| `migrations` | Database schema, as plain SQL |
| `scripts/migrate.mjs` | Applies new migrations, once each |
| `src/components` | Upload and preview screens |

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

`review_queue` is a view of the issues still waiting for a person. Triggers block edits and deletes of originals and history, and write the audit trail. Migrations run during production builds on Vercel, each in its own transaction, and destructive statements are refused.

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

The tests cover each cleaning rule, duplicate matching, apartment units, shifted and malformed rows, unreadable files, and both challenge files. One test compares every value the engine keeps with the clean file, leaving out disputed prices, and expects no mismatches.

## Data

`data/` holds the synthetic files supplied with the challenge. `messy-properties.csv` is the import to clean. `properties.csv` is used only as an answer key in tests, never as an input to the cleaning rules.

## Known limitations

- City and ZIP checks use the open-source `zipcodes` list, which has gaps. A ZIP or city it does not know is accepted, not flagged.
- An unquoted comma shifts a row's values. Rows with the wrong number of columns are rejected, but if a value is also missing the count can look right, and only the checks on each value can catch it.
- A property at the same address with different details is sent to a person, because it may be a separate unit.

## More

- [Decision log](docs/DECISION_LOG.md)
- [AI log](docs/AI_LOG.md)
