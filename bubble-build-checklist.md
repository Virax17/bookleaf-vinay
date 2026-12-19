# Bubble build checklist

Do the parts in order and tick each box. Details live in [bubble-schema.md](bubble-schema.md) (data) and [bubble-api-steps.md](bubble-api-steps.md) (n8n link). Bubble's editor menus move around between versions, so if a label differs, look for the closest one. The working reference for how each page should look is `dashboard/index.html`.

Files you need: `import/authors.csv`, `books.csv`, `royalty_records.csv`, `payouts.csv`.

## Part 0: Check the plan (5 min)

- [ ] Open **Settings → API**. Note whether **"Enable Workflow API and backend workflows"** is available on your plan. If not, use Plan B in `bubble-api-steps.md` section 8.
- [ ] Decide the n8n webhook URL (from the live workflow) and keep it handy for Part 7.

## Part 1: Option sets (Data tab → Option sets)

Create each set, then add every value exactly as spelled.

- [ ] `UserRole`: Author, Admin
- [ ] `ProductionStage`: Manuscript Received, Editing, Cover Design, Typesetting, Proofreading, ISBN Assignment, Printing, Distribution Setup, Published & Live
- [ ] `Platform`: Amazon India, Flipkart, Amazon US, Amazon UK, BookLeaf Store
- [ ] `PrintPartner`: In-House, Repro India, Epitome Books
- [ ] `NotifStatus`: Pending, Processing, Success, Failed

## Part 2: Data types (Data tab → Data types)

Field types are in `bubble-schema.md` section 3. Create them in this order so relations exist when needed.

- [ ] **User**: add `role` (UserRole). Add `author_profile` after Author exists (next item).
- [ ] **Author**: `author_id` text, `name`, `email`, `phone`, `city` text, `joined_date` date
- [ ] Go back to **User** and add `author_profile` (type Author)
- [ ] **Book**: `book_id`, `title`, `isbn`, `genre` text; `author` (Author); `publication_date` date; `stage` (ProductionStage); `mrp`, `royalty_per_copy` numbers; `print_partner` (PrintPartner); `available_on` (Platform, **this field is a list**)
- [ ] **RoyaltyRecord**: `book` (Book), `author` (Author), `copies_sold`, `total_earned`, `total_paid`, `total_pending` numbers, `last_payout_date` date
- [ ] **Payout**: `book`, `author`, `payout_date` date, `amount` number, `note` text
- [ ] **NotificationLog**: `author`, `request_id` text, `status` (NotifStatus), `triggered_by` (User), `is_bulk` yes/no, `requested_at` date, `subject`, `body`, `error_type`, `error_message` text, `completed_at` date

## Part 3: Import the data (Data tab → App data)

Open **Settings → General** and make sure the app is in **development** version. Use **Upload CSV** per type.

- [ ] **Authors**: upload `authors.csv`. Map each column to its field. Expect 10 rows.
- [ ] Export or view the Authors to see Bubble's unique ID for each. The Books and records files link by `author_id`, so for each relation column either (a) add a Bubble-ID column to the CSV before upload, or (b) upload without the relation and set it with the one-off workflow below.
- [ ] **Books**: upload `books.csv` (18 rows). Check that `available_on` imported as a list of 2 to 5 platforms, and that the stage value matched the option set (e.g. `Cover Design`).
- [ ] **RoyaltyRecords**: upload `royalty_records.csv` (18 rows).
- [ ] **Payouts**: upload `payouts.csv` (12 rows). Leave `amount` empty.
- [ ] If you used option (b): the simplest way is a backend workflow `link_book` (Part 7 needs backend workflows anyway) with parameters Book and author_id text, that sets `author` = `Do a search for Authors:first item` (author_id = the parameter). Run it with *Schedule API workflow on a list* over the Books. Repeat for RoyaltyRecords and Payouts using their `author_id`-based lookups (and the book by `book_id`). If this is too fiddly with 18 rows, entering the links by hand is also fine.
- [ ] Run the checks in `bubble-schema.md` section 8: counts 10 / 18 / 18 / 12, every Book has an author, Priya Sharma earned 19,908 / paid 16,338 / pending 3,570.

## Part 4: Users and login

- [ ] Sign up one **admin** user in the app, then in **Data → App data → User** set `role = Admin`.
- [ ] Sign up at least two **author** users (e.g. Priya Sharma and Rohit Kapoor). Set each one's `role = Author` and `author_profile` to the matching Author.
- [ ] Add a **login/signup page** (`index`) with email, password and a *Sign the user up/in* workflow. After login, *Go to page*: `admin` if `Current User's role is Admin`, else `dashboard`.
- [ ] On pages `dashboard` and `admin`, add a workflow *When page is loaded*: if `Current User is not logged in` (or wrong role) → *Go to page index*.

## Part 5: Privacy rules (Data tab → Privacy), **do this before building pages**

Follow the table in `bubble-schema.md` section 6.

- [ ] For every type, delete or empty the permissions of **Everyone else**.
- [ ] Author, Book, RoyaltyRecord, Payout: add an **Admin** rule (`Current User's role is Admin`, all permissions) and an **Owner** rule (`author` matches `Current User's author_profile`, allow *Find in searches* and *View all fields*). For Author the owner condition is `This Author is Current User's author_profile`.
- [ ] NotificationLog: Admin rule only.
- [ ] User: admins view all fields; keep `role` and `author_profile` non-editable for everyone else.
- [ ] Test now: log in as Priya, open a page that lists *all* Books. She must see only her 2.

## Part 6: Pages

### Author page `dashboard`
- [ ] Heading: `Current User's author_profile's name`.
- [ ] Four number tiles from `Do a search for RoyaltyRecords (author = Current User's author_profile)`: `:each item's total_earned:sum`, `total_paid:sum`, `total_pending:sum`, `copies_sold:sum`. Format as ₹ currency.
- [ ] A **Repeating group** of RoyaltyRecords (same search). Columns: book's title, stage, mrp, copies, earned, paid, pending, last payout date.
- [ ] **Badge** text element in each row, with conditionals from `bubble-schema.md` section 5: grey *In production*, green *Paid up* (pending = 0), yellow *Pending* (≤ 90 days since payout), red *Overdue* (older, or no payout and published over 90 days ago). Use dates relative to `Current date/time`.
- [ ] Show `—` when mrp or date is empty (conditional, so production books don't error).

### Admin page `admin`
- [ ] Summary tiles across all RoyaltyRecords (same sums, no author filter).
- [ ] A **dropdown** filter: All / Overdue / Pending / Paid.
- [ ] A **Repeating group** of Authors with columns for name, city, book count, and the sums from a per-row search; the status badge uses the worst status among the author's records. Filter the group with `:filtered` using the dropdown.
- [ ] Clicking a row opens `admin_author` (or a popup) with the same book table as the author page for that Author, plus the Payouts list.
- [ ] Add the **Generate & Send Royalty Summary** button (Part 7).
- [ ] **Notification Log** section or page: repeating group of NotificationLogs sorted by Created Date descending; show author, status, `body` in a popup, error message.

## Part 7: Connect to n8n

Full detail in `bubble-api-steps.md`; this is the tick-list.

- [ ] Section 1: make the three secrets. Webhook secret (you invent it) goes in an n8n Header Auth credential and in Bubble as a **Private** header. The Anthropic key lives only in n8n. The Bubble API token (Settings → API → Generate a new API token) goes in the n8n `Report to Bubble` credential. Never store them in the database or the repo.
- [ ] Section 2: Plugins → add **API Connector** → API `BookLeaf n8n`, shared header `Authorization: Bearer <webhook secret>` (Private). Add call `Royalty summary` (Action, JSON, POST, n8n webhook URL) with body `{request_id, log_id, author:{author_id, name, books:<books_json>}}` and parameters `request_id, log_id, author_id, author_name, books_json`. Tick the *include errors in response* option.
- [ ] In n8n click *Listen for test event*, then in Bubble fill sample values (use `import/payloads/AUTH001.json`'s books) and **Initialize call**. Expect a 202.
- [ ] Section 3: the button workflow, in this order: (1) only when no Processing log for this author in the last 10 minutes; (2) create NotificationLog with status **Processing**, request_id `author_id & "-" & Current date/time:formatted as UNIX`, triggered_by, is_bulk no, requested_at; (3) call the API with `log_id` = the new log's unique id; (4) on error set the log Failed (delete it on a 409 and say "Already in progress"). Disable the button while a Processing log exists.
- [ ] Section 4: backend workflow `royalty_summary_result`, public, **not** runnable without authentication, ignore privacy rules, parameters `request_id, log_id, author_id, status, subject, body, error_type, error_message, completed_at`. Steps: get the log by unique id, then update it only when request_id and author_id match and its status is Processing.
- [ ] Put the endpoint `https://<app>.bubbleapps.io/version-test/api/1.1/wf/royalty_summary_result` into n8n's `Config → bubble_callback_url` (drop `/version-test` for live).
- [ ] Section 6: add the 10-minute stale-log failure (`mark_stale_failed`).
- [ ] Section 7 (optional): bulk send button.

## Part 8: Test (use `bubble-api-steps.md` section 9)

- [ ] Author A cannot open Author B's data via a search or by typing the URL.
- [ ] Click the button for Priya: log goes Pending → Processing → Success, and the email text appears.
- [ ] Click again immediately: you get the duplicate/cooldown response and no second log overwrite.
- [ ] Break something on purpose (wrong secret, n8n off): log ends as Failed with a readable reason.
- [ ] Production books (Midnight in Mysore, Raising Roots) show without errors.
- [ ] Farhan Sheikh (nothing pending) gets a "no pending royalties" email.

## Part 9: Hand-in

- [ ] Take screenshots of: author page, admin list, Notification Log, privacy rules, API Connector, backend workflow.
- [ ] Copy learning notes from `bubble-api-steps.md` section 10 into the README.
- [ ] Switch the n8n workflow to **Active** and use the production webhook URL, not the test URL.
