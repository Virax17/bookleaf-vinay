# BookLeaf Author Royalty Dashboard

A Bubble app where authors see their books and royalties, and admins send each author an AI-written royalty summary email through n8n. Everything here is built from `data/bookleaf_sample_data.json` (10 authors, 18 books).

| Piece | File | What it is |
| --- | --- | --- |
| Data model | [bubble-schema.md](bubble-schema.md) | Option sets, data types, privacy rules, import plan |
| Integration | [bubble-api-steps.md](bubble-api-steps.md) | Bubble API Connector, callback endpoint, Notification Log |
| Automation | [n8n/](n8n/NOTES.md) | Workflow JSON, its Code-node sources, offline tests |
| Dashboard | `dashboard/index.html` | Standalone working demo (open by double-click; rebuild with `node scripts/build-dashboard.mjs`) |
| Seed data | `import/*.csv` | Generated Bubble import files |
| Test payloads | `import/payloads/*.json` | One webhook request body per author, ready to POST to n8n |

## Setup

Requires Node 18+. No dependencies.

```powershell
node scripts/prepare-import.mjs   # validates the dataset, writes import/
node scripts/test-dataset.mjs     # runs all 10 authors through the n8n code
node n8n/build.mjs; node n8n/test.mjs
```

`prepare-import.mjs` fails if the dataset breaks a rule from the schema doc (earned = paid + pending, 10/18/18/12 row counts, Priya Sharma's totals, 9 authors with pending money).

## Importing into Bubble

Follow section 7 of [bubble-schema.md](bubble-schema.md) with these files, in order:

1. `authors.csv` (10 rows)
2. `books.csv` (18): `author_id` is the source ID. Map it to the Author relation by matching `author_id`, or set the links with a one-off workflow. `available_on` is comma-separated for the Platform list. `stage` already uses the ProductionStage values.
3. `royalty_records.csv` (18): link by `book_id` and `author_id`.
4. `payouts.csv` (12): `amount` is intentionally empty. The dataset has only the latest payout date per book, so amounts are not invented.

## Data notes

- `In Production - Cover Design` and `... Typesetting` become stage `Cover Design` / `Typesetting`; those two books have no price, date, platforms or partner.
- The dataset's latest payout dates are from 2025. Run against today's date, every author with pending money (all but Farhan Sheikh) is `overdue` by the 90-day rule. That is correct behaviour for stale sample data, not a bug; use a fixed clock if you want a mixed demo.
- The ISBNs contain literal `X` placeholders, so they are stored as text.

## Not verified

The Bubble app itself is not in this repo (Bubble is built in its editor), and the n8n workflow has not been imported into a live n8n or called with real Anthropic or Bubble credentials. Only the code and data checks above have been run.
