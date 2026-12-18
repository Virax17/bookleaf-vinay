# Bubble ↔ n8n integration: step-by-step

Connects the Bubble app (see `bubble-schema.md`) to the n8n workflow (see `n8n/NOTES.md`).
Two directions: **Bubble → n8n** (API Connector, outgoing) and **n8n → Bubble** (a backend API workflow, incoming callback).

> Bubble's editor changes often. Menu names below are from memory and may differ slightly in your editor; where I am unsure I say "verify". The data contract (field names, status values) is exact and matches `n8n/src/validate.js` and `check.js`.

## 0. Check your plan first (5 minutes, saves hours)

The incoming callback needs Bubble's **backend workflows / Workflow API** (Settings → API). I believe these are not available on the Free plan, so check this before building anything else:

- Settings → API: can you tick **Enable Workflow API and backend workflows**?
- If yes: follow sections 1–6 as written.
- If no: use **Plan B** (section 8): n8n answers the same HTTP request with the finished email, and Bubble writes the log itself. No incoming endpoint is needed. Tell me and I will add that mode to the n8n workflow.

## 1. Secrets (three, all different)

| Secret | Created where | Used where |
| --- | --- | --- |
| Webhook secret (you invent a long random string) | n8n Header Auth credential on the webhook | Bubble API Connector, **Private** header on the n8n call |
| Anthropic API key | Anthropic console | n8n credential only |
| Bubble API token | Bubble Settings → API → Generate a new API token | n8n credential on `Report to Bubble` (`Authorization: Bearer <token>`) |

Never put any of these in a database field, page state, URL parameter or the repo.

## 2. Outgoing call: API Connector (Bubble → n8n)

Plugins → Add plugins → **API Connector** → Add another API.

- API name: `BookLeaf n8n`
- Authentication: *None / self-handled*
- Shared header: `Authorization` = `Bearer <webhook secret>`, tick **Private**.

Add a call:
- Name: `Royalty summary`
- Use as: **Action**
- Data type: **JSON**
- Method / URL: `POST` / `<your n8n webhook URL>` (use the *test* URL while initializing, the *production* URL afterwards)
- Body type: JSON, body:

```json
{
  "request_id": "<request_id>",
  "log_id": "<log_id>",
  "author": {
    "author_id": "<author_id>",
    "name": "<author_name>",
    "books": <books_json>
  }
}
```

Parameters: `request_id`, `log_id`, `author_id`, `author_name` (text, not private) and `books_json` (text; **uncheck "Key / Parameter is a string"-style quoting** if your editor offers it, because this value is already JSON and must not be wrapped in quotes; verify).

Tick **Include errors in response and allow workflow actions to continue**, so a 409 or a timeout does not crash the workflow and you can react to it (verify the wording in your editor).

**Initialize the call:** in n8n open the webhook node and click *Listen for test event*. In Bubble fill the parameters with a realistic test payload, e.g. `books_json` = `[{"book_id":"B1","title":"Test Book","stage":"Published & Live","publication_date":"2024-01-10","copies_sold":10,"total_earned":1000,"total_paid":1000,"total_pending":0,"last_payout_date":"2026-11-01"}]`, then click **Initialize call**. Bubble learns the response shape from n8n's `202 {"status","request_id","log_id"}`.

### What `books_json` must contain

A JSON array, one object per book of the author, with exactly these keys (empty dates as `""` are accepted):

`book_id, title, stage, publication_date, copies_sold, total_earned, total_paid, total_pending, last_payout_date`

`stage` must be one of the ProductionStage option values (`Published & Live`, `Cover Design`, ...).

Build it in the workflow with a search plus text formatting, roughly:

```
"[" & Search for RoyaltyRecords (author = this Author) :formatted as text
   content: {"book_id":"<book's book_id : JSON-safe>","title":"<book's title : JSON-safe>","stage":"<book's stage's display>",
             "publication_date":"<book's publication_date : formatted YYYY-MM-DD>","copies_sold":<copies_sold>,
             "total_earned":<total_earned>,"total_paid":<total_paid>,"total_pending":<total_pending>,
             "last_payout_date":"<last_payout_date : formatted YYYY-MM-DD>"}
   delimiter: ,
 & "]"
```

Use Bubble's **`:formatted as JSON-safe`** on every text field (titles can contain quotes). Test the string by pasting it into any JSON validator.

## 3. Admin button: "Generate & Send Royalty Summary"

Workflow on the author detail page, button click:

1. **Only when:** `Search for NotificationLogs (author = this Author, status = Processing, Created Date > Current date/time − 10 minutes) :count = 0`. Otherwise show an alert "A summary is already in progress for this author" (this is Bubble's own duplicate guard).
2. **Create a new NotificationLog:** `author` = this Author, `status` = Processing, `request_id` = `this Author's author_id & "-" & Current date/time:formatted as UNIX`, `triggered_by` = Current User, `is_bulk` = no, `requested_at` = Current date/time. Creating it as *Processing* (not Pending) means a very fast callback can never arrive before the status exists.
3. **Plugins: BookLeaf n8n - Royalty summary** with `request_id` = Result of step 2's request_id, `log_id` = **Result of step 2's unique id**, `author_id`, `author_name` and `books_json` from section 2.
4. **If the call failed** (Only when: Result of step 3 is an error / status code is not 2xx; verify what your editor exposes): make changes to Result of step 2: `status` = Failed, `error_type` = `n8n_rejected` (or `n8n_unreachable` when there is no response), `error_message` = the error message, `completed_at` = Current date/time. Show an alert with that message. For a **409** (n8n says a summary is already running) delete the new log instead and show "Already in progress".
5. **If the call succeeded:** nothing else to do; the log stays *Processing* until the callback arrives. A 202 means "accepted", not "done".

Disable the button while an active log exists: button → Conditional → *This element is not clickable* when the same search `:count > 0`, and set the button text to "Sending…" with the same condition.

## 4. Incoming callback: backend API workflow (n8n → Bubble)

Backend workflows (Workflow → API Workflows) → **New API workflow**:

- Name: `royalty_summary_result`
- Tick **Expose as a public API workflow**; keep **This workflow can be run without authentication** *unticked* (so the Bearer token is required).
- Tick **Ignore privacy rules when running the workflow** (the caller is not a logged-in user).
- Parameters (all text unless noted): `request_id`, `log_id`, `author_id`, `status`, `subject`, `body`, `error_type`, `error_message`, `completed_at` (try type *date*; if Bubble rejects the ISO string, use text).

Steps:
1. **Get the log:** `Get data from thing by unique id`: `log_id` as NotificationLog (no search needed; this is why section 3 passes the unique id).
2. **Make changes to that NotificationLog**, *Only when all of:*
   - the log's `request_id` = parameter `request_id`
   - the log's author's `author_id` = parameter `author_id`
   - the log's `status` is Processing  *(this makes the callback idempotent: n8n retries up to 3 times, and a second delivery after Success/Failed is ignored)*

   Set: `status` = parameter `status` converted to the NotifStatus option (use `NotifStatus:filtered` / a conditional on the text: `Success` → Success, otherwise Failed), `subject`, `body`, `error_type`, `error_message`, `completed_at`.

Then in **n8n**, open `Config` and set `bubble_callback_url` to `https://<your-app>.bubbleapps.io/version-test/api/1.1/wf/royalty_summary_result` (drop `/version-test` for the live app), and put the Bubble API token in the `Report to Bubble` credential.

## 5. Notification Log page (admin)

Repeating group: `Search for NotificationLogs :sorted by Created Date (descending)`. Columns: author name, requested_at, status (colour via conditionals: Processing grey, Success green, Failed red), error_message, and a "View email" popup showing `subject` and `body`. Bubble only updates the list in near-real-time if the search is on the page; add *Do every 5 seconds → refresh* only if the log looks stale in testing.

## 6. Don't leave the admin staring at a spinner

A 202 only means "accepted". Two things can still go wrong: n8n never calls back, or the callback is rejected. Bound the wait:

- **Preferred (backend workflows available):** in step 5 of section 3 add *Schedule API workflow* `mark_stale_failed` in 10 minutes with the log as parameter. It sets the log to Failed (`error_type` = `timeout`) **only when** its status is still Processing.
- **Alternative (no scheduling):** on the admin page's *Page is loaded* (and optionally *Do every 30 seconds*), run *Make changes to a list of things*: NotificationLogs with `status = Processing` and `Created Date < Current date/time − 10 minutes` → `status` = Failed, `error_type` = `timeout`. Add an admin "Mark as failed" button as a manual escape hatch.

The same 10-minute window matches `lock_minutes` in n8n, so a timed-out author can be retried.

## 7. Bulk trigger

Main admin page button: "Send to all authors with pending royalties".

Eligible authors: `Search for Authors` filtered to those with `Search for RoyaltyRecords (author = this Author) :each item's total_pending :sum > 0` (store this list in a page state `queue`).

- **With backend workflows:** *Schedule API workflow on a list* over `queue`, running a backend workflow that does exactly the single-send steps (skip when an active log exists; create log with `is_bulk` = yes; call n8n).
- **Without:** a **custom event** `send_one` that takes the first author of the page state `queue`, runs the single-send steps, removes that author from `queue`, and re-triggers itself *only when* `queue:count > 0`. This sends one request per author, sequentially, which also keeps you under any rate limit.

Either way each author gets its own request, log and request_id, and authors already in progress are skipped, not re-sent.

## 8. Plan B: no incoming endpoint (if your plan blocks backend workflows)

Make n8n reply with the *result* instead of an acknowledgement:

1. n8n: move `Acknowledge Bubble` to the end of the flow and have it return `{status, subject, body, error_type, error_message}`; drop `Report to Bubble`.
2. Bubble: the API Connector call now takes a few seconds and returns those fields. Step 3 of section 3 is followed by *Make changes to Result of step 2* using **Result of step 3's** values (Success / Failed), or Failed with `n8n_unreachable` if the call errored.
3. Trade-off: the admin's browser waits for the AI call (typically 5–15 seconds; confirm Bubble's API timeout), and a closed tab mid-call can leave a log in Processing, so keep the stale-log cleanup from section 6.

## 9. Test plan

1. **Contract test, no Bubble needed** (PowerShell, synthetic data; replace the URL and secret):

```powershell
curl.exe -i -X POST "<n8n test webhook URL>" -H "Authorization: Bearer <webhook secret>" -H "Content-Type: application/json" -d '{"request_id":"t-1","log_id":"log-1","author":{"author_id":"A-1","name":"Asha Verma","books":[{"book_id":"B1","title":"River Songs","stage":"Published & Live","publication_date":"2024-01-10","copies_sold":300,"total_earned":12000,"total_paid":9000,"total_pending":3000,"last_payout_date":"2026-11-01"}]}}'
```

   Expect `202`. Without the header expect `403`. Send it twice quickly after publishing: the second is `200 duplicate` (same `request_id`) or `409` (different one).
2. **Callback test:** `curl.exe -i -X POST "https://<your-app>.bubbleapps.io/version-test/api/1.1/wf/royalty_summary_result" -H "Authorization: Bearer <Bubble API token>" -H "Content-Type: application/json" -d '{"request_id":"...","log_id":"<a real log id>","author_id":"...","status":"Success","subject":"Test","body":"Hello","completed_at":"2026-12-18T10:00:00.000Z"}'` then check the log updated, and that sending it again changes nothing.
3. **End to end:** click the button; watch the log go Processing → Success; open the email; check the n8n execution.
4. **Failure paths to show in the recording:** remove the Anthropic key (log becomes Failed, `ai_error`); wrong Bubble token (n8n execution fails after 3 retries, Bubble log times out); double-click the button (second click blocked).

## 10. What to say in the README (learning notes you can reuse)

- Why the payload goes in the webhook (no Data API needed, consistent snapshot).
- Why `log_id` is Bubble's unique id (one lookup, no search) and `request_id` is separate (idempotency key).
- The three secrets and where each lives.
- Everything that did not work at first and how you fixed it (the assignment explicitly asks for this).
