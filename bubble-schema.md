# Bubble database schema: Author Royalty Dashboard

Designed from `bookleaf_sample_data.json` (10 authors, 18 books). Build it in Bubble: **Data tab → Data types / Option sets**.
Every design choice has a "why" line, because you will need to explain it to the founders and put it in the README.

## 1. What the dataset gives us (facts the design must respect)

- 10 authors, 18 books, one author has several books. Author fields: `author_id, name, email, phone, city, joined_date`.
- Book fields: `book_id, title, isbn, genre, publication_date, status, mrp, author_royalty_per_copy, print_partner, available_on[]`.
- Royalty fields (per book): `total_copies_sold, total_royalty_earned, royalty_paid, royalty_pending, last_royalty_payout_date`.
- `earned = paid + pending` holds for every book. There is **no transaction history**, only cumulative totals and one latest payout date.
- Edge cases: 2 books in production (`In Production - Cover Design`, `In Production - Typesetting`) with null publication date, MRP, payout date and empty `available_on`; 6 books have `royalty_paid = 0` and no payout date (4 of them with pending money); `print_partner` is null on the 2 production books.
- 17 distinct genre strings (`Poetry / Urdu Literature`, `Romance / Humor`, ...). Platforms: 5 values. Print partners: 3 values.

## 2. Option sets (fixed vocabularies; create these first)

| Option set | Values | Why |
| --- | --- | --- |
| `UserRole` | Author, Admin | Drives privacy rules and page access. |
| `ProductionStage` | Manuscript Received, Editing, Cover Design, Typesetting, Proofreading, ISBN Assignment, Printing, Distribution Setup, Published & Live | The BookLeaf Knowledge Base defines these stages. "Published" is just the last stage, so one field covers both "published" and "in production" without two fields that can disagree. |
| `Platform` | Amazon India, Flipkart, Amazon US, Amazon UK, BookLeaf Store | Avoids typos; lets Book hold a *list* of platforms. |
| `PrintPartner` | In-House, Repro India, Epitome Books | Same reason. |
| `NotifStatus` | Pending, Processing, Success, Failed | The status values the n8n callback and Notification Log use. |

Genre stays plain **text**: the 17 values are free-form combinations, and an option set would add maintenance for no benefit.

## 3. Data types

Currency is INR everywhere; use Bubble **number** fields and format as currency in the UI.

### User (built-in type, add fields)
| Field | Type | Notes |
| --- | --- | --- |
| role | UserRole | Admin or Author. Never expose this field in any editable UI. |
| author_profile | Author | The Author record this login belongs to. Empty for admins. |

*Why:* keeping login (User) separate from the business record (Author) means an author's data exists before they sign up, and admins need no Author record.

### Author
| Field | Type |
| --- | --- |
| author_id | text (`AUTH001`, the source ID, kept for traceability) |
| name | text |
| email | text |
| phone | text |
| city | text |
| joined_date | date |

### Book
| Field | Type | Notes |
| --- | --- | --- |
| book_id | text (`BK001`) | Source ID. |
| author | **Author** | Many books → one author. |
| title | text | |
| isbn | text | Text, not number: hyphens, and the sample values contain `X`. |
| genre | text | |
| publication_date | date | Empty for books in production. |
| stage | ProductionStage | `Published & Live` or the production stage. |
| mrp | number | Empty for books in production. |
| royalty_per_copy | number | From `author_royalty_per_copy`. |
| print_partner | PrintPartner | Empty allowed. |
| available_on | list of Platform | Empty for books in production. |

Derived, **not stored**: `is_published` = `stage is Published & Live`.

### RoyaltyRecord (one per book)
| Field | Type | Notes |
| --- | --- | --- |
| book | **Book** | One-to-one with Book. |
| author | **Author** | Deliberately duplicated from `book's author` so privacy rules and author totals do not need to hop through Book. |
| copies_sold | number | |
| total_earned | number | |
| total_paid | number | |
| total_pending | number | |
| last_payout_date | date | Empty if never paid. |

*Why a separate type, not fields on Book:* a book's catalogue facts (title, ISBN, MRP) and its financial position change for different reasons and are read by different screens. It also leaves room for per-quarter records later, and keeps the book list cheap to load.

*Rule to enforce at import:* `total_earned = total_paid + total_pending`; reject rows where it does not hold.

### Payout (payout history for the admin detail page)
| Field | Type | Notes |
| --- | --- | --- |
| book | Book | |
| author | Author | Duplicated, same reason as above. |
| payout_date | date | |
| amount | number | **Leave empty** for seeded rows. |
| note | text | e.g. `Seeded from last_royalty_payout_date; amount unknown`. |

The source only has a *latest payout date* per book and cumulative paid, so we cannot know any single payout's amount. Seed one Payout per book that has a `last_royalty_payout_date` (12 rows), leave `amount` empty, and say so in the README. Do not invent amounts. New real payouts could be appended later without a schema change.

### NotificationLog (the "Notification Log" in the admin portal)
| Field | Type | Notes |
| --- | --- | --- |
| author | Author | |
| request_id | text | Generated by Bubble per click; sent to n8n; the callback must echo it. Doubles as the idempotency key. |
| status | NotifStatus | Starts as Pending, then Processing, then Success or Failed. |
| triggered_by | User | The admin who clicked. |
| is_bulk | yes/no | Distinguishes a bulk run from a single send. |
| subject | text | Filled by the n8n callback. |
| body | text | Filled by the n8n callback (the generated email). |
| error_type | text | Filled on failure. |
| error_message | text | Filled on failure. |
| requested_at | date | Set on creation (Bubble's built-in `Created Date` also works). |
| completed_at | date | Set by the callback. |

## 4. Relationships at a glance

```
User ──(author_profile)──▶ Author ◀──(author)── Book ◀──(book)── RoyaltyRecord
                              ▲                    ▲
                              ├──(author)── Payout─┘(book)
                              └──(author)── NotificationLog ──(triggered_by)──▶ User
```
One author has many books. One book has one RoyaltyRecord and many Payouts. `author` is stored on every child so each privacy rule is a single comparison.

## 5. Calculations: store vs compute

- **Per-book numbers** (copies, earned, paid, pending, last payout): stored, because they come from the dataset.
- **Author totals** (total earned / paid / pending, book count): compute with a search, not a stored field, so they can never drift from the book data. In Bubble: `Do a search for RoyaltyRecords (author = X)` then `:each item's total_pending` then `:sum`.
- **Badge** (green / yellow / red / in production): compute in the UI with conditionals, because "overdue" depends on today's date:
  - In production (stage is not Published & Live): grey "In production".
  - `total_pending = 0` → green.
  - `total_pending > 0` and (`last_payout_date` is within 90 days of today) → yellow.
  - `total_pending > 0` and (`last_payout_date` older than 90 days, **or** empty and `publication_date` older than 90 days) → red.
- Admin filter "overdue / pending / paid": with only 10 authors, filter in the repeating group with `:filtered` on these conditions. If you later need it server-side, add a stored `payout_status` field refreshed by a workflow.

## 6. Privacy rules (Data tab → Privacy)

Leave "Everyone else (default)" with **no permissions** on every type. Add two rules per type:

| Type | Rule "Admin" | Rule "Owner" |
| --- | --- | --- |
| Author | `Current User's role is Admin` → all permissions | `Current User's author_profile is This Author` → find in searches + view all fields |
| Book | same | `This Book's author is Current User's author_profile` → find + view all |
| RoyaltyRecord | same | `This RoyaltyRecord's author is Current User's author_profile` → find + view all |
| Payout | same | same pattern on `author` |
| NotificationLog | same | **No owner rule**: authors never see the log |
| User | admin: view all fields | Bubble's default (self only); keep `role` and `author_profile` non-editable |

Test it exactly as the evaluators will: log in as two different authors and try to open the other's data via search and direct URL.

## 7. Import plan (dataset → Bubble)

1. Create the option sets, then the data types above.
2. Import the 10 **Authors** (CSV upload under Data → App data, or enter them by hand if the plan blocks it).
3. Import the 18 **Books**. The importer needs each book's author as a Bubble relation, so export the Authors to get their unique IDs and add them as a column, or set the 18 links with a one-off workflow. Check how the importer maps relation columns and list fields (`available_on`) before relying on it.
4. Import the 18 **RoyaltyRecords** the same way, linking each to its Book and Author.
5. Create the 12 **Payout** rows from the non-empty `last_royalty_payout_date` values.
6. Create user accounts: 1 admin, and an author login linked via `author_profile` for each author you want to test (at least two, to prove isolation).

## 8. Sanity checks after import

- 10 Authors, 18 Books, 18 RoyaltyRecords, 12 Payouts.
- Every Book has an author; every RoyaltyRecord has a book and an author.
- For all 18 records `total_earned = total_paid + total_pending`.
- Priya Sharma (AUTH001): earned 19,908, paid 16,338, pending 3,570.
- Exactly 9 authors have pending > 0; Farhan Sheikh has none.
- The 2 production books show the stage and empty price, date and platforms without errors.
