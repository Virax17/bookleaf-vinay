// Turn the AI reply (or the failure that replaced it) into the callback payload for Bubble.
// Anything that is not a clean, figure-consistent email becomes status "Failed" with a reason.
const v = $('Validate & Compute').first().json;
const facts = $('Prompt Builder').first().json.facts;
const res = $input.first().json;

function done(status, subject, body, errorType, errorMessage) {
  return [{
    json: {
      callback_ready: v.callback_ready,
      callback: {
        request_id: v.request_id, log_id: v.log_id, author_id: v.author_id, status,
        subject: subject || '', body: body || '',
        error_type: errorType || '', error_message: String(errorMessage || '').slice(0, 500),
        completed_at: new Date().toISOString(),
      },
    },
  }];
}
const fail = (type, msg) => done('Failed', '', '', type, msg);

if (res.error || res.type === 'error') {
  const e = res.error;
  return fail('ai_error', (e && (e.message || e.description)) || (typeof e === 'string' ? e : JSON.stringify(e || res)));
}
if (res.stop_reason === 'max_tokens') return fail('ai_truncated', 'The model stopped at the token limit before finishing the email.');

const blocks = Array.isArray(res.content) ? res.content : [];
const out = blocks.filter((b) => b && b.type === 'text').map((b) => b.text).join('').trim();
if (!out) return fail('ai_empty', 'The model returned no text.');

const open = out.indexOf('{');
const close = out.lastIndexOf('}');
let parsed = null;
try { parsed = JSON.parse(out.slice(open, close + 1)); } catch (e) { /* handled below */ }
if (!parsed || typeof parsed.subject !== 'string' || typeof parsed.body !== 'string') return fail('ai_output_invalid', 'The reply was not the expected {subject, body} JSON.');

const subject = parsed.subject.trim();
const body = parsed.body.trim();
const lower = body.toLowerCase();
const problems = [];
if (subject.length < 5 || subject.length > 150) problems.push('subject length');
if (body.length < 150 || body.length > 6000) problems.push('body length');
if (!lower.includes(String(facts.author_first_name).toLowerCase())) problems.push('missing author name');
const titles = facts.published_books.map((b) => b.title).concat(facts.books_in_production.map((b) => b.title));
for (const t of titles) if (!lower.includes(t.toLowerCase())) problems.push('missing title "' + t + '"');
if (facts.published_books.length) {
  if (!body.includes(facts.totals.earned)) problems.push('missing total earned ' + facts.totals.earned);
  if (!body.includes(facts.totals.paid)) problems.push('missing total paid ' + facts.totals.paid);
  if (!facts.totals.pending_is_zero && !body.includes(facts.totals.pending)) problems.push('missing total pending ' + facts.totals.pending);
}
for (const secret of [v.request_id, v.log_id, v.author_id]) if (secret && body.includes(secret)) problems.push('leaks an internal ID');
if (problems.length) return fail('ai_output_invalid', 'Email failed checks: ' + problems.join('; '));

return done('Success', subject, body, '', '');
