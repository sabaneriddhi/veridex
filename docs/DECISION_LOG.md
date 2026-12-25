# Decision Log

Working notes, updated at each milestone and trimmed to one page before submission.

Build window: Dec 24, 2026, 7:23 PM to Dec 25, 2026, 7:23 PM (US Eastern).

## Decisions so far

1. **Decision:** Never match records on the supplied `id`. **Options:** match on `id`; match on attributes; match on address. **Why:** 20 IDs in the messy file are shared by different homes, and 119 of about 120 homes share year built, lot size, ARV and rent with another home. Only the address tells homes apart.
2. **Decision:** The trusted source depends on the field. **Options:** one source always wins; newest always wins; decide per field. **Why:** County records should be reliable for physical facts, but county is the odd one out in all three believable price conflicts. A person still confirms price conflicts.
3. **Decision:** One Next.js app in TypeScript. **Options:** Next.js alone; Python FastAPI plus a separate front end. **Why:** One language and one deployment leave more time for the rules.
4. **Decision:** Vercel and Neon Postgres. **Options:** a single server with SQLite; separate back-end hosting; Vercel and Neon. **Why:** Data must survive a redeploy, and both have free plans.
5. **Decision:** Turn off Next.js Cache Components. **Options:** keep the template default; render on request. **Why:** Import results and the review queue must never show stale decisions.
6. **Decision:** Learn from the file instead of hardcoding answers. **Options:** a list of known typos and date formats; evidence in each file. **Why:** The system may be run on unseen data. Date order comes from dates that can only be read one way. A city typo is corrected only when a spelling one letter away is far more common in the same state and the ZIP does not contradict it.
7. **Decision:** Fill a gap only when every other record of that home agrees. **Options:** estimate from similar homes; take the first value; require agreement. **Why:** A guess that looks like a fact is worse than a visible gap.
8. **Decision:** Drop a value we do not believe instead of showing it with a warning. **Options:** keep and flag; drop and flag. **Why:** A $12 price must never reach a report. The original stays visible in the record's list of changes.
9. **Decision:** Copy values between records only when their physical details agree. **Options:** trust the address alone; require details to match. **Why:** Two units can share an address with no unit number. Copying between them would create a false record that looks verified.
10. **Decision:** Reject any row whose column count differs from the header. **Options:** try to repair it; allow spare blank cells; reject. **Why:** An unquoted comma in a price shifts every later value, and a repair would be a guess. Rejected rows stay visible with the reason.
11. **Decision:** Check cities and ZIPs against real places. **Options:** state-level ranges only; the file's own evidence; a list of real ZIPs. **Why:** State ranges accepted a Houston ZIP for a Dallas home. The list also stops one real city being "corrected" into another.
12. **Decision:** Keep what arrived, what the engine concluded and what people decided in separate tables that are never overwritten. **Options:** one table edited in place; separate layers. **Why:** A bad import can be rolled back without losing originals or review work, and every value can be traced.
13. **Decision:** Let Postgres enforce the rules, with plain SQL migrations. **Options:** an ORM with checks in the app; database constraints and triggers. **Why:** Code can forget to write an audit entry. A trigger cannot. It also leaves one less library to explain.
14. **Decision:** Run migrations by hand, naming the target database. **Options:** run on deploy; run by hand. **Why:** The first version ran them in the production build, so any push could change live data. Now a person has to choose to. The cost is remembering to migrate before deploying code that needs it.
15. **Decision:** Analyze the file again when it is saved. **Options:** store the preview the browser sends back; analyze on the server. **Why:** A browser can send anything. The saved result comes from the file itself, and all of it is stored or none of it.
16. **Decision:** Open saved imports by link, with no public list. **Options:** list every import; link only. **Why:** There are no accounts yet, so a list would show everyone's files to anyone who visits.

## Assumptions

- At least three unambiguous dates, with none against, are needed before a file's day and month order is inferred.
- Dates with dashes are day-first and dates with slashes are month-first. Every unambiguous date in the file fits this. 39 dates could be read either way.
- A price under $10,000, over $20 million, made only of nines (seven or more), or far from the estimated value is not believable. Square footage must be 300 to 20,000. These limits are judgment calls and live in `src/engine/rules.ts`.
- Triggers stop mistakes, not a determined database owner, who could switch them off.
- Missing year built, lot size, property type, status or listing date does not send a record to review. Location, price, beds, baths and square footage do.
- "In the future" is judged by today's date in US Eastern time, so the three future-dated listings will stop being flagged as those days pass.

## What broke

- The first production build failed twice. Google Fonts could not be reached from the build machine, so fonts now ship with the app. The template's caching mode also rejected the health route, so it was turned off (decision 5).
- The template's Node 20 types conflicted with Vitest, so the types now match Node 22, the version the project runs on.
