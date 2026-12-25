# AI Log

Working notes, completed before submission.

## Tools I used

- Claude: read the brief, profiled the data, proposed the architecture, and wrote the project setup, rules engine, tests and preview screen.

## How the work was verified

- The messy file was profiled with a separate Python script before the engine was written. The engine's counts match that script, and tests lock them in.
- `properties.csv` is used as an answer key: every value the engine keeps is compared with it, except disputed prices.
- The clean file produces no issues, which checks for false alarms.
- The upload flow was run in a real browser at desktop and phone sizes.

## Full history

The exported conversation will be linked here.
