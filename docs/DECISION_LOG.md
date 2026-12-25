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
17. **Decision:** Work out the trusted record when it is shown. **Options:** store it in its own table; derive it. **Why:** A stored copy can fall out of step with the records behind it. A derived one also undoes itself when an import is rolled back.
18. **Decision:** Never choose between two prices, even when most sources agree. **Options:** majority wins; county wins; ask a person. **Why:** Only three homes in the sample disagree, one of them a tie. That is too little evidence for a rule, and price matters most. The better supported price is shown as a hint.
19. **Decision:** Let the most recent listing decide status, dates and estimates. **Options:** treat every difference as a conflict; newest wins. **Why:** These change over time, so a difference is expected. All 30 duplicated homes have different listing dates, and asking about each would bury the real conflicts.
20. **Decision:** Ask one question per home and field. **Options:** one per flagged record; one per home and field. **Why:** Four records that disagree on a price are one problem. The answer is saved against each flagged record, so the audit history stays complete.
21. **Decision:** Refuse an answer if the question changed after the page was opened. **Options:** last answer wins; refuse and show the latest. **Why:** Two reviewers could otherwise overwrite each other without knowing.
22. **Decision:** Let a reviewer enter an unusual value, but not an impossible one. **Options:** apply the same limits as the import; accept anything; check only that it is possible. **Why:** A person may know that a $25 million price is right. Nobody can be right about a ZIP from another state.
23. **Decision:** Protect writing with one shared passcode and leave reading public. **Options:** accounts; a passcode for the whole site; a passcode for writing. **Why:** The demo has to open without signing in, but strangers must not be able to put homes in doubt. Accounts would take longer than the build window allows.
24. **Decision:** Turn writing off when no passcode is set. **Options:** allow writing; turn it off. **Why:** A missing setting should never open the database to everyone.
25. **Decision:** After a rollback, check the affected homes for conflicts nobody was asked about. **Options:** leave the queue alone; check again. **Why:** A repeated value is asked about once. If the import that carried the question is rolled back, the disagreement could remain with no question left to answer.
26. **Decision:** Export only settled homes by default, and leave undecided values blank in the full export. **Options:** export the best guess; leave undecided homes out; blank and labelled. **Why:** Once a value is in someone's spreadsheet, nobody can see that it was in doubt.
27. **Decision:** Test on invented files whose true values are known. **Options:** more hand-written cases only; also generate files. **Why:** Rules tuned on one sample can fail elsewhere. The generator uses real cities from the whole country, writes each home the way several careless sources would, and checks that nothing untrue is trusted and no two homes are merged.
28. **Decision:** Use a date order only if the same source shows it. **Options:** one order per file; one per source. **Why:** A file can combine American and European feeds. This changes nothing in the sample, where every source has clear dates of its own.
29. **Decision:** Score sources on the data as it arrived, from four parts whose weights are shown to the user. **Options:** count problems left after fixing; score the original data; let a model judge. **Why:** Fixing a source's mistakes should not make the source look reliable. Listing the same home as another source costs nothing, because that is how conflicts are found.
30. **Decision:** Show import names on the public quality page only after unlocking. **Options:** list everything; hide the page; hide names and links. **Why:** Saved imports open with an unlisted link, and a public list would have given those links away.
31. **Decision:** Score each home by subtracting whole points from 100, each with a reason. **Options:** a weighted average; a model's rating; deductions. **Why:** Anyone can check the sum by hand and see what to fix. A disputed value costs points once, as a disagreement, and not again as a missing value.
32. **Decision:** Place homes at the Census center of their ZIP, or else their city. **Options:** a geocoding service; the coordinates in the `zipcodes` package; Census files. **Why:** The files have no coordinates. A service would cost money or send every address to someone else. The package was compared with the Census: some of its Alaska ZIPs are over 600 miles off, 306 have no position, and PO box ZIPs share a stand-in point. It is still used for checking names, where that matters less.
33. **Decision:** Draw the map from borders shipped with the app. **Options:** a map library with online tiles; own drawing. **Why:** No new dependency, key or outside request, and ZIP centers would look more exact than they are on a street map.
34. **Decision:** Hide addresses on the public map until it is unlocked. **Options:** show all; hide the map; hide addresses. **Why:** Decision 30 keeps imports unlisted, and a public map of every address would undo that. An import's own map shows them, because its link already does.

## Assumptions

- At least three unambiguous dates, with none against, are needed before a file's day and month order is inferred.
- Dates with dashes are day-first and dates with slashes are month-first. Every unambiguous date in the file fits this. 39 dates could be read either way.
- A price under $10,000, over $20 million, made only of nines (seven or more), or far from the estimated value is not believable. Square footage must be 300 to 20,000. These limits are judgment calls and live in `src/engine/rules.ts`.
- Triggers stop mistakes, not a determined database owner, who could switch them off.
- Missing year built, lot size, property type, status or listing date does not send a record to review. Location, price, beds, baths and square footage do.
- "In the future" is judged by today's date in US Eastern time, so the three future-dated listings will stop being flagged as those days pass.

## What broke

- The first phone checks missed sideways scrolling, because an emulated phone widens its reported width to fit the overflow. Pages are now measured against the device's real width. That showed long names pushing the Approve buttons off a small screen.
- The first production build failed twice. Google Fonts could not be reached from the build machine, so fonts now ship with the app. The template's caching mode also rejected the health route, so it was turned off (decision 5).
- The template's Node 20 types conflicted with Vitest, so the types now match Node 22, the version the project runs on.
