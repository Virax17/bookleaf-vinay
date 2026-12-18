// Duplicate guard (defence in depth; Bubble's one-active-log-per-author rule is the primary guard).
// State lives in workflow static data. n8n only persists it for PRODUCTION (published) runs, and saves it
// when an execution finishes, so this reliably blocks retries and repeat clicks, not two calls in the same second.
const cfg = $('Config').first().json;
const req = $input.first().json;
if (!req.valid) return [{ json: { ...req, duplicate: false, duplicate_reason: null } }];

const lockMs = (Number(cfg.lock_minutes) || 10) * 60000;
const coolMs = (Number(cfg.cooldown_minutes) || 10) * 60000;
const now = new Date().getTime();
const store = $getWorkflowStaticData('global');
const state = store.dedupe && typeof store.dedupe === 'object' ? store.dedupe : {};
state.locks = state.locks || {};   // author_id -> { request_id, at }   while a summary is being generated
state.recent = state.recent || {}; // author_id -> { request_id, at }   after a summary was delivered to Bubble

for (const k of Object.keys(state.locks)) if (!state.locks[k] || now - state.locks[k].at > lockMs) delete state.locks[k];
for (const k of Object.keys(state.recent)) if (!state.recent[k] || now - state.recent[k].at > coolMs) delete state.recent[k];

const lock = state.locks[req.author_id];
const recent = state.recent[req.author_id];
const same = (e) => !!e && e.request_id === req.request_id;
let reason = null;
let code = 409;
if (same(lock) || same(recent)) { reason = 'duplicate_request_id'; code = 200; }
else if (lock) reason = 'summary_in_progress';
else if (recent) reason = 'recently_sent';

if (!reason) {
  state.locks[req.author_id] = { request_id: req.request_id, at: now };
  store.dedupe = state;
  return [{ json: { ...req, duplicate: false, duplicate_reason: null } }];
}
store.dedupe = state;
const messages = {
  duplicate_request_id: 'This request_id was already accepted. Nothing new was started.',
  summary_in_progress: 'A summary for this author is already being generated. Nothing new was started.',
  recently_sent: 'A summary for this author was delivered in the last ' + Math.round(coolMs / 60000) + ' minutes. Nothing new was started.',
};
return [{
  json: {
    ...req, duplicate: true, duplicate_reason: reason, ack_status_code: code,
    ack_response: { status: reason === 'duplicate_request_id' ? 'duplicate' : 'rejected_duplicate', reason, message: messages[reason], request_id: req.request_id, log_id: req.log_id },
  },
}];
