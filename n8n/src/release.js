// Release the per-author lock when the run ends (callback delivered, skipped, or failed).
// Harmless for runs that never took a lock (validation failures); a lock is released only by its owner.
const items = $input.all();
const first = items[0] ? items[0].json : {};
const v = $('Validate & Compute').first().json;
const status = $('Callback Configured?').first().json.callback.status;
const delivered = !first.error && first.callback_ready !== false;

const store = $getWorkflowStaticData('global');
const state = store.dedupe;
if (state && state.locks) {
  const lock = state.locks[v.author_id];
  if (lock && lock.request_id === v.request_id) {
    delete state.locks[v.author_id];
    // Cooldown only after a Success that reached Bubble, so failed runs can be retried immediately.
    if (delivered && status === 'Success') {
      state.recent = state.recent || {};
      state.recent[v.author_id] = { request_id: v.request_id, at: new Date().getTime() };
    }
    store.dedupe = state;
  }
}
return items;
