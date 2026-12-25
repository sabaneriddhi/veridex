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
- [ ] Rules engine: normalize, validate, match, merge
- [ ] Database, CSV import and preview
- [ ] Results screen with quality by source
- [ ] Review queue and record history
- [ ] Export and import rollback
- [ ] Mobile check and unseen-data tests

## Architecture

Next.js and TypeScript, hosted on Vercel, with Postgres on Neon planned. The rules engine will be plain functions with no database or UI code, so it can be tested alone.

## Running locally

Needs Node 22 or newer.

```bash
git clone https://github.com/sabaneriddhi/veridex.git
cd veridex
npm install
npm run dev
```

Open http://localhost:3000. No environment variables are needed yet. `DATABASE_URL` will be required once the database milestone lands; see `.env.example`.

## Tests

```bash
npm test
npm run lint
npm run typecheck
```

## Data

`data/` holds the synthetic files supplied with the challenge. `messy-properties.csv` is the import to clean. `properties.csv` is used only as an answer key in tests, never as an input to the cleaning rules.

## More

- [Decision log](docs/DECISION_LOG.md)
- [AI log](docs/AI_LOG.md)
