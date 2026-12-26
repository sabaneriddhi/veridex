# AI Log

Working notes, completed before submission.

## Tools I used

- Claude: read the brief, profiled the data, proposed the architecture, and wrote the project setup, rules engine, tests and preview screen.

## Where the AI was wrong

The first version of the rules engine passed all 74 of its own tests but still made unsafe corrections. I listed edge cases to double-check before the database work, and probing them showed that it:

- merged two apartments into one home when the unit number was in its own column
- copied a bathroom count between two records at one address whose bedrooms and size disagreed
- "corrected" Allen, TX to Alden because copied rows made Alden look common
- decided the date order for a whole file from a single date
- accepted a Houston ZIP for a Dallas home
- let shifted values through when a price had an unquoted comma and the last cell was blank

Each one was fixed and now has a test.

## How the work was verified

- The messy file was profiled with a separate Python script before the engine was written. The engine's counts match that script, and tests lock them in.
- `properties.csv` is used as an answer key: every value the engine keeps is compared with it, except disputed prices.
- The clean file produces no issues, which checks for false alarms.
- The upload flow was run in a real browser at desktop and phone sizes.

## Full history

https://github.com/sabaneriddhi/veridex/blob/main/docs/AI_History
