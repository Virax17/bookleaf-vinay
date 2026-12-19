# n8n import test checklist

Goal: prove the workflow `n8n/royalty-summary.workflow.json` works in a real n8n, step by step, before Bubble is involved. Offline tests (`node n8n/test.mjs`) only cover the Code nodes and the wiring; everything below is what they cannot show.

Test requests use the files in `import/payloads/` (one per author). Replace `<N8N>` with your n8n base URL (e.g. `https://your-n8n.example.com`) and `<SECRET>` with your webhook secret.

## Part 0: Before you start

- [ ] `node n8n/build.mjs; node n8n/test.mjs` still prints PASS.
- [ ] You have: an n8n instance (cloud or self-hosted), an Anthropic API key, and a webhook secret you invented (long random string).
- [ ] You can see executions in n8n (Executions tab) so you can inspect each node.

## Part 1: Import

- [ ] n8n → Workflows → **Import from file** → choose `n8n/royalty-summary.workflow.json`.
- [ ] The workflow opens with **20 nodes**, including two yellow sticky notes (Setup Notes, Contract Notes), and the title "BookLeaf Royalty Summary". It is **inactive**.
- [ ] No node shows a red warning triangle except for missing credentials (next part). If a node shows "unknown node" or "parameter issue", note the node name: the notes warn that parameter formats may need a tweak on import. Likely candidates: `Config` (Set v3.4), `Request Valid?` / `Not a Duplicate?` (If v2.2), `Acknowledge Bubble` (Respond to Webhook v1.4), `Ask Claude` / `Report to Bubble` (HTTP Request v4.2).

## Part 2: Credentials

- [ ] **Webhook:** create a *Header Auth* credential: name `Authorization`, value `Bearer <SECRET>`. Attach it to `Royalty Summary Webhook`.
- [ ] **Ask Claude:** create a *Header Auth* credential: name `x-api-key`, value = your Anthropic key. Attach it. Confirm the extra header `anthropic-version: 2023-06-01` is present.
- [ ] **Report to Bubble:** create a *Header Auth* credential: name `Authorization`, value `Bearer <Bubble API token>`. For now you can use a dummy value, since the first tests skip the callback.
- [ ] Open `Config` and check the defaults: model `claude-haiku-5-5`, max_tokens 1500, minimum payout 1000, window 45, overdue 90, lock 10, cooldown 10. Confirm the model ID is one your Anthropic account can use.
- [ ] Leave `bubble_callback_url` as the placeholder for now (it contains `YOUR-APP`, so the callback is skipped and nothing is sent anywhere).

## Part 3: Test URL, happy path

Click **Listen for test event** on the webhook node, then send (PowerShell):

```powershell
$h = @{ Authorization = "Bearer <SECRET>" }
Invoke-RestMethod -Method Post -Uri "<N8N>/webhook-test/royalty-summary" -Headers $h -ContentType "application/json" -InFile import/payloads/AUTH001.json
```

- [ ] Response is HTTP **202** with `{"status":"accepted","request_id":"req-AUTH001","log_id":"log-AUTH001"}`.
- [ ] `Validate & Compute`: output `valid: true`; `facts.totals` shows earned ₹19,908, paid ₹16,338, pending ₹3,570.
- [ ] `Duplicate Guard`: `duplicate: false`.
- [ ] `Prompt Builder`: produces an `anthropic_request` with the model and no internal IDs in the user message.
- [ ] `Ask Claude`: HTTP 200 from Anthropic, a text reply. (A 401 means the key credential is wrong; a 404 or model error means the Config model ID is not valid.)
- [ ] `Check AI Output`: `ok`/Success, and the email contains Priya's name, both book titles and the three totals.
- [ ] `Callback Configured?` takes the **false** branch → `Callback Skipped` → `Release Lock`. Execution ends green.

## Part 4: Authentication

- [ ] Send the same request with **no** Authorization header: n8n rejects it (403) and no execution starts.
- [ ] Send with a **wrong** secret: also rejected.

## Part 5: Validation failures (expect 400 and a Failed path)

Use a copy of a payload and break one thing each time.

- [ ] Missing `request_id` → 400, `errors` mentions `request_id is required`.
- [ ] Empty `author.books` → 400.
- [ ] `total_earned` not equal to paid + pending → 400 naming the book.
- [ ] A stage value like `In Production - Typesetting` (not a valid option) → 400 listing the allowed stages. (The generated payloads already use `Typesetting`, so this one must be broken by hand.)
- [ ] For each: `Request Valid?` takes the **false** branch → `Failure Payload`. If `log_id` is present, a Failed callback payload is built (not sent while the URL is a placeholder).

## Part 6: All ten authors

Run the happy-path request for each of `AUTH001` to `AUTH010` (change the file name). Wait out the 10-minute cooldown, or use a different `request_id` only once the previous run is finished and expect 409 within the cooldown. Easiest: send one author at a time and wait ten minutes between repeats of the *same* author.

- [ ] AUTH008 Farhan Sheikh: totals show pending ₹0, and the email says no pending royalties.
- [ ] AUTH003 Ananya Reddy and AUTH006 Arjun Malhotra: never paid; email does not invent a payout date for them. Pending is above ₹1,000.
- [ ] AUTH009 Kavita Deshmukh: pending ₹850 is **below the ₹1,000 minimum**, so the email explains the rollover instead of a pay-by date. One book is in production and appears under "books in production".
- [ ] AUTH007 Sneha Kulkarni: 3 books, one in production (Midnight in Mysore).
- [ ] Spot-check that no email shows an internal ID (`BK0xx`, `AUTHxxx`, `log-`).

## Part 7: Duplicate and lock behaviour (needs the **production** URL)

Workflow static data does not persist for test runs, so activate the workflow first and use `<N8N>/webhook/royalty-summary`. Use a **fresh** `request_id` for each case by editing the JSON.

- [ ] Send AUTH001 and, within seconds, the **same** `request_id` again → second response is 200 `duplicate`, no new AI call in Executions.
- [ ] Send AUTH001 with a **different** `request_id` while the first is running → 409.
- [ ] After a Success, send a different `request_id` for the same author within 10 minutes → 409 (cooldown).
- [ ] After a **Failed** run for an author, a new request is accepted immediately.

## Part 8: AI failure paths

- [ ] Temporarily set the Anthropic credential to a wrong key and send a request → `Ask Claude` retries once, then the run ends on the Failed path with `ai_error`.
- [ ] Set `max_tokens` in `Config` to something tiny (e.g. 30) → `Check AI Output` reports `ai_truncated` and the email is **not** treated as success.
- [ ] Restore the key and `max_tokens` = 1500.

## Part 9: Callback to Bubble

Do this once the Bubble backend workflow exists.

- [ ] Put the real URL in `Config → bubble_callback_url` (`https://<app>.bubbleapps.io/version-test/api/1.1/wf/royalty_summary_result`), and the Bubble API token in the `Report to Bubble` credential.
- [ ] Send AUTH001. `Report to Bubble` returns 200 and the log in Bubble becomes Success with subject and body.
- [ ] Callback body fields: `request_id, log_id, author_id, status, subject, body, error_type, error_message, completed_at`. Compare with the Bubble parameters.
- [ ] Point the URL at a wrong path: `Report to Bubble` retries 3 times, then `Release Lock (Bubble unreachable)` → `Fail Run`, and the execution shows as **failed** in n8n. Restore the URL.
- [ ] Send a deliberately invalid payload that includes a `log_id`: Bubble's log becomes Failed with `validation_error`.

## Part 10: Go-live

- [ ] Activate the workflow and note the **production** webhook URL for the Bubble API Connector (not `webhook-test`).
- [ ] Credentials contain no secrets in node parameters; the exported JSON stays free of keys (`node n8n/test.mjs` checks the repo copy).
- [ ] If you changed anything in the editor to make the import work, export the workflow, replace `n8n/royalty-summary.workflow.json`, and mirror the change into `n8n/build.mjs`, otherwise the next `node n8n/build.mjs` will overwrite your fix.
- [ ] Update `n8n/NOTES.md` "Not verified" to say what you now verified.
