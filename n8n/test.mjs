// Offline tests: run the real Code-node sources against synthetic authors with a fixed clock,
// and check the built workflow's wiring. No network, credentials or real author data are used.
// Run: node n8n/test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';

const dir = new URL('.', import.meta.url);
const read = (p) => readFileSync(new URL(p, dir), 'utf8');
const workflow = JSON.parse(read('royalty-summary.workflow.json'));
const node = (name) => workflow.nodes.find((n) => n.name === name) ?? assert.fail(`Missing node: ${name}`);
const config = Object.fromEntries(node('Config').parameters.assignments.assignments.map((f) => [f.name, f.value]));
config.bubble_callback_url = 'https://example.bubbleapps.io/api/1.1/wf/royalty_summary_result';

let NOW = Date.UTC(2026, 11, 18, 10, 0, 0); // 18 Dec 2026
class FakeDate extends Date { constructor(...a) { a.length ? super(...a) : super(NOW); } static now() { return NOW; } }

function run(name, context, current = {}, store = {}) {
  const js = node(name).parameters.jsCode;
  const result = new Script(`(function(){${js}\n})()`).runInNewContext({
    $: (n) => ({ first: () => ({ json: context[n] }) }),
    $input: { first: () => ({ json: current }), all: () => [{ json: current }] },
    $getWorkflowStaticData: () => store,
    Date: FakeDate,
  }, { timeout: 1000 });
  return JSON.parse(JSON.stringify(result));
}

// ---- synthetic fixtures (not BookLeaf data) ----
const book = (o) => ({ book_id: 'B' + Math.random().toString(36).slice(2, 6), title: 'T', stage: 'Published & Live', publication_date: '2024-01-10',
  copies_sold: 10, total_earned: 1000, total_paid: 1000, total_pending: 0, last_payout_date: '2026-11-01', ...o });
const asha = {
  author_id: 'A-1', name: 'Asha Verma', books: [
    book({ title: 'River Songs', total_earned: 12000, total_paid: 12000, total_pending: 0, copies_sold: 300 }),
    book({ title: 'City Notes', total_earned: 5000, total_paid: 3000, total_pending: 2000, last_payout_date: '2026-11-20', copies_sold: 120 }),
    book({ title: 'Old Ledger', total_earned: 4000, total_paid: 2500, total_pending: 1500, last_payout_date: '2026-06-01', copies_sold: 90 }),
    book({ title: 'Winter Draft', stage: 'Cover Design', publication_date: null, total_earned: 0, total_paid: 0, total_pending: 0, last_payout_date: null, copies_sold: 0 }),
  ],
};
const paidUp = { author_id: 'A-2', name: 'Ravi Menon', books: [book({ title: 'Quiet Roads', total_earned: 8000, total_paid: 8000, total_pending: 0 })] };
const small = { author_id: 'A-3', name: 'Neha Iyer', books: [book({ title: 'Tiny Tales', total_earned: 850, total_paid: 0, total_pending: 850, last_payout_date: null, publication_date: '2026-11-01' })] };
const neverPaid = { author_id: 'A-4', name: 'Omar Khan', books: [book({ title: 'Long Wait', total_earned: 3000, total_paid: 0, total_pending: 3000, last_payout_date: null, publication_date: '2025-09-01' })] };
const request = (author, id = 'req-1') => ({ request_id: id, log_id: 'log-' + id, author });

function validate(payload) {
  const context = { Config: config, 'Royalty Summary Webhook': { body: payload } };
  return { out: run('Validate & Compute', context)[0].json, context };
}

// ---- workflow structure ----
assert.equal(workflow.active, false, 'ships unpublished');
assert.equal(node('Royalty Summary Webhook').parameters.authentication, 'headerAuth', 'webhook must require auth');
assert.ok(workflow.nodes.every((n) => !n.credentials), 'no credentials in the export');
assert.ok(JSON.parse(JSON.stringify(config)).bubble_callback_url.includes('example'), 'sanity');
assert.equal(node('Ask Claude').onError, 'continueRegularOutput', 'AI failure must reach the Failed path');
assert.equal(node('Report to Bubble').onError, 'continueErrorOutput', 'Bubble failure must reach the error branch');
const names = new Set(workflow.nodes.map((n) => n.name));
const edges = Object.entries(workflow.connections).flatMap(([from, c]) => c.main.flatMap((o, i) => o.map((l) => ({ from, to: l.node, out: i }))));
for (const e of edges) assert.ok(names.has(e.from) && names.has(e.to), `Dangling connection ${e.from} -> ${e.to}`);
const reach = new Set(['Royalty Summary Webhook']);
for (let changed = true; changed;) { changed = false; for (const e of edges) if (reach.has(e.from) && !reach.has(e.to)) { reach.add(e.to); changed = true; } }
for (const n of workflow.nodes.filter((n) => !n.type.endsWith('stickyNote'))) assert.ok(reach.has(n.name), `${n.name} is unreachable`);
const has = (from, to, out = 0) => edges.some((e) => e.from === from && e.to === to && e.out === out);
assert.ok(has('Duplicate Guard', 'Acknowledge Bubble') && has('Acknowledge Bubble', 'Request Valid?'), 'ack must precede processing');
assert.ok(has('Not a Duplicate?', 'Duplicate Ignored', 1) && has('Request Valid?', 'Failure Payload', 1));
assert.ok(has('Report to Bubble', 'Release Lock (Bubble unreachable)', 1) && has('Release Lock (Bubble unreachable)', 'Fail Run'), 'Bubble outage must release the lock then fail visibly');
assert.ok(has('Callback Skipped', 'Release Lock') && has('Report to Bubble', 'Release Lock', 0));

// ---- validation, figures and statuses ----
let { out: v } = validate(request(asha));
assert.equal(v.valid, true, JSON.stringify(v.errors));
assert.equal(v.ack_status_code, 202);
const f = v.facts;
assert.deepEqual([f.totals.earned, f.totals.paid, f.totals.pending], ['₹21,000', '₹17,500', '₹3,500']);
assert.equal(f.totals.copies_sold, 510);
const status = Object.fromEntries(f.published_books.map((b) => [b.title, b.status]));
assert.deepEqual(status, { 'River Songs': 'fully_paid', 'City Notes': 'pending', 'Old Ledger': 'overdue' }, 'green / yellow / red rules');
assert.deepEqual(f.books_in_production, [{ title: 'Winter Draft', current_stage: 'Cover Design' }]);
assert.equal(f.totals.overall_status, 'overdue');
assert.equal(f.published_books[2].days_since_last_payout, 200);
assert.equal(f.payout.minimum_payout, '₹1,000');
assert.equal(validate(request(paidUp)).out.facts.totals.overall_status, 'fully_paid');
assert.equal(validate(request(paidUp)).out.facts.totals.pending_is_zero, true);
const sm = validate(request(small)).out.facts;
assert.equal(sm.payout.pending_is_below_minimum, true, 'below the minimum rolls over');
assert.equal(sm.published_books[0].status, 'pending', 'young book with no payout is not overdue');
assert.equal(validate(request(neverPaid)).out.facts.published_books[0].status, 'overdue', 'old book never paid is overdue');
assert.equal(validate(request(neverPaid)).out.facts.payout.pending_is_below_minimum, false);
assert.equal(inrCheck(1234567), '₹12,34,567');
function inrCheck(n) { const c = { Config: config, 'Royalty Summary Webhook': { body: request({ author_id: 'X', name: 'X Y', books: [book({ total_earned: n, total_paid: n, total_pending: 0 })] }) } }; return run('Validate & Compute', c)[0].json.facts.totals.earned; }

// payout cycle against the Knowledge Base rule: paid within 45 days of the quarter ending
assert.deepEqual([f.payout.cycle.phase, f.payout.cycle.pay_by], ['between_windows', '2027-02-14'], '18 Dec: Q3 window (to 14 Nov) is over; next is Q4 end + 45 days');
NOW = Date.UTC(2026, 9, 20);
assert.deepEqual([validate(request(asha)).out.facts.payout.cycle.phase, validate(request(asha)).out.facts.payout.cycle.pay_by], ['payout_window_open', '2026-11-14'], '20 Oct is inside the Q3 window');
NOW = Date.UTC(2026, 11, 18, 10);

// invalid payloads
const bad = (mutate) => { const p = structuredClone(request(asha)); mutate(p); return validate(p).out; };
for (const [label, fn] of Object.entries({
  'no request_id': (p) => { delete p.request_id; },
  'no log_id': (p) => { delete p.log_id; },
  'no books': (p) => { p.author.books = []; },
  'earned != paid + pending': (p) => { p.author.books[0].total_pending = 1; },
  'negative amount': (p) => { p.author.books[0].total_paid = -5; },
  'text amount': (p) => { p.author.books[0].total_earned = 'lots'; },
  'unknown stage': (p) => { p.author.books[0].stage = 'Done'; },
  'published without date': (p) => { p.author.books[0].publication_date = null; },
  'bad payout date': (p) => { p.author.books[0].last_payout_date = 'someday'; },
  'duplicate book id': (p) => { p.author.books[1].book_id = p.author.books[0].book_id; },
})) { const r = bad(fn); assert.equal(r.valid, false, label); assert.equal(r.ack_status_code, 400, label); }
assert.equal(run('Validate & Compute', { Config: config, 'Royalty Summary Webhook': { body: 'oops' } })[0].json.valid, false, 'non-object body');
const fp = run('Failure Payload', {}, bad((p) => { p.author.books = []; }))[0].json;
assert.deepEqual([fp.callback.status, fp.callback.error_type, fp.callback_ready], ['Failed', 'validation_error', true]);
assert.equal(run('Failure Payload', {}, bad((p) => { delete p.log_id; }))[0].json.callback_ready, false, 'no log to update');

// ---- duplicate guard ----
const store = {};
const guard = (payload, current) => { const { out, context } = validate(payload); return run('Duplicate Guard', context, current ?? out, store)[0].json; };
const rel = (rid, st, delivered = true, author = asha) => run('Release Lock', { 'Validate & Compute': { request_id: rid, author_id: author.author_id }, 'Callback Configured?': { callback: { status: st } } }, delivered ? { ok: true } : { error: { message: 'x' } }, store);
const age = (bucket, aid, min) => { store.dedupe[bucket][aid].at -= min * 60000; };
let g = guard(request(asha, 'r1'));
assert.equal(g.duplicate, false);
assert.equal(store.dedupe.locks['A-1'].request_id, 'r1');
g = guard(request(asha, 'r1'));
assert.deepEqual([g.duplicate_reason, g.ack_status_code, g.ack_response.status], ['duplicate_request_id', 200, 'duplicate']);
g = guard(request(asha, 'r2'));
assert.deepEqual([g.duplicate_reason, g.ack_status_code, g.ack_response.status], ['summary_in_progress', 409, 'rejected_duplicate']);
assert.equal(store.dedupe.locks['A-1'].request_id, 'r1', 'a rejected duplicate must not steal the lock');
assert.equal(guard(request(paidUp, 'r3')).duplicate, false, 'other authors are independent');
assert.equal(guard(request({ ...asha, books: [] }, 'r9')).duplicate, false, 'invalid requests are never duplicates');
rel('someone-else', 'Success');
assert.equal(store.dedupe.locks['A-1'].request_id, 'r1', 'only the owner releases');
rel('r1', 'Failed');
assert.equal(guard(request(asha, 'r4')).duplicate, false, 'retry after a Failed run');
rel('r4', 'Success', false);
assert.equal(guard(request(asha, 'r5')).duplicate, false, 'Success that never reached Bubble: no cooldown');
rel('r5', 'Success');
g = guard(request(asha, 'r6'));
assert.deepEqual([g.duplicate_reason, g.ack_status_code], ['recently_sent', 409]);
age('recent', 'A-1', 11);
assert.equal(guard(request(asha, 'r7')).duplicate, false, 'cooldown expires');
age('locks', 'A-1', 11);
assert.equal(guard(request(asha, 'r8')).duplicate, false, 'stale lock from a crashed run expires');
assert.equal(rel('never', 'Failed', true, neverPaid).length, 1, 'release is harmless without a lock');

// ---- prompt ----
const ctx = { Config: config, 'Validate & Compute': v };
const prompt = run('Prompt Builder', ctx, v)[0].json.anthropic_request;
assert.equal(prompt.model, 'claude-haiku-5-5');
assert.match(prompt.system, /untrusted/i);
assert.match(prompt.system, /48 hours/);
assert.match(prompt.system, /45 days/);
const userMsg = prompt.messages[0].content;
for (const t of ['River Songs', 'City Notes', 'Old Ledger', 'Winter Draft', 'Cover Design', '₹3,500']) assert.ok(userMsg.includes(t), `prompt lacks ${t}`);
for (const secret of ['req-1', 'log-req-1', 'A-1']) assert.ok(!userMsg.includes(secret) && !prompt.system.includes(secret), `prompt leaks ${secret}`);

// ---- AI output checks ----
const checkCtx = { 'Validate & Compute': v, 'Prompt Builder': { facts: f } };
const check = (res) => run('Check AI Output', checkCtx, res)[0].json;
const reply = (obj) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] });
const goodBody = `Dear Asha,\n\nHere is your BookLeaf royalty summary as of ${f.as_of}.\n- River Songs: 300 copies, earned ₹12,000, paid ₹12,000, pending ₹0\n- City Notes: 120 copies, earned ₹5,000, paid ₹3,000, pending ₹2,000\n- Old Ledger: 90 copies, earned ₹4,000, paid ₹2,500, pending ₹1,500\nTotals: earned ${f.totals.earned}, paid ${f.totals.paid}, pending ${f.totals.pending}. Winter Draft is at Cover Design.\n\nWarm regards,\nThe BookLeaf Royalty Team`;
const ok = check(reply({ subject: 'Your BookLeaf royalty summary', body: goodBody }));
assert.deepEqual([ok.callback.status, ok.callback.request_id, ok.callback.log_id, ok.callback.author_id], ['Success', 'req-1', 'log-req-1', 'A-1']);
assert.ok(ok.callback.completed_at.startsWith('2026-12-18'));
assert.ok(check(reply('```json\n' + JSON.stringify({ subject: 'Your summary', body: goodBody }) + '\n```')).callback.status === 'Success', 'tolerates a code fence');
const failType = (res) => { const r = check(res); assert.equal(r.callback.status, 'Failed'); assert.ok(r.callback.error_message); return r.callback.error_type; };
assert.equal(failType({ error: { message: '429 rate limited' } }), 'ai_error');
assert.equal(failType({ type: 'error', error: { message: 'overloaded' } }), 'ai_error');
assert.equal(failType({ stop_reason: 'max_tokens', content: [] }), 'ai_truncated');
assert.equal(failType({ content: [] }), 'ai_empty');
assert.equal(failType(reply('not json at all')), 'ai_output_invalid');
assert.equal(failType(reply({ subject: 'Hi' })), 'ai_output_invalid');
assert.equal(failType(reply({ subject: 'Your summary', body: goodBody.replace(f.totals.pending, '₹999') })), 'ai_output_invalid', 'wrong pending total');
assert.equal(failType(reply({ subject: 'Your summary', body: goodBody.replace('Old Ledger', 'Something') })), 'ai_output_invalid', 'missing a book');
assert.equal(failType(reply({ subject: 'Your summary', body: goodBody + ' ref log-req-1' })), 'ai_output_invalid', 'leaks an internal id');
assert.equal(check({ error: 'x' }).callback_ready, true);
config.bubble_callback_url = 'https://YOUR-APP.bubbleapps.io/x';
assert.equal(validate(request(asha)).out.callback_ready, false, 'placeholder callback URL is skipped, not called');

console.log('PASS: structure, validation, statuses, payout cycle, duplicate guard, prompt and AI-output checks');
