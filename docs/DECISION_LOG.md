# Decision Log

Working notes, updated at each milestone and trimmed to one page before submission.

Build window: Dec 24, 2026, 7:23 PM to Dec 25, 2026, 7:23 PM (US Eastern).

## Decisions so far

1. **Decision:** Never match records on the supplied `id`. **Options:** match on `id`; match on attributes; match on address. **Why:** 20 IDs in the messy file are shared by different homes, and 119 of about 120 homes share year built, lot size, ARV and rent with another home. Only the address tells homes apart.
2. **Decision:** The trusted source depends on the field. **Options:** one source always wins; newest always wins; decide per field. **Why:** County records should be reliable for physical facts, but county is the odd one out in all three believable price conflicts. A person still confirms price conflicts.
3. **Decision:** One Next.js app in TypeScript. **Options:** Next.js alone; Python FastAPI plus a separate front end. **Why:** One language and one deployment leave more time for the rules.
4. **Decision:** Vercel and Neon Postgres. **Options:** a single server with SQLite; separate back-end hosting; Vercel and Neon. **Why:** Data must survive a redeploy, and both have free plans.
5. **Decision:** Turn off Next.js Cache Components. **Options:** keep the template default; render on request. **Why:** Import results and the review queue must never show stale decisions.

## Assumptions

- Dates with dashes are day-first and dates with slashes are month-first. Every unambiguous date in the file fits this. 39 dates could be read either way.

## What broke

- The first production build failed twice. Google Fonts could not be reached from the build machine, so fonts now ship with the app. The template's caching mode also rejected the health route, so it was turned off (decision 5).
- The template's Node 20 types conflicted with Vitest, so the types now match Node 22, the version the project runs on.
