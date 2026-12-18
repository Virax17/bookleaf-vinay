// Builds royalty-summary.workflow.json from the Code-node sources in ./src.
// Run: node n8n/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const dir = new URL('.', import.meta.url);
const src = (name) => readFileSync(new URL(`src/${name}.js`, dir), 'utf8');
// Stable ids: the same name always gets the same id, so rebuilding does not churn the JSON.
const id = (name) => { const h = createHash('sha1').update(name).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

const nodes = [];
const add = (name, type, typeVersion, position, parameters, extra = {}) => {
  nodes.push({ parameters, id: id(name), name, type, typeVersion, position, ...extra });
};
const code = (name, file, position) => add(name, 'n8n-nodes-base.code', 2, position, { jsCode: src(file) });
const ifNode = (name, position, left, op, right = undefined) => add(name, 'n8n-nodes-base.if', 2.2, position, {
  conditions: {
    options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
    conditions: [{ id: id(name + '-cond'), leftValue: left, rightValue: right, operator: { type: 'boolean', operation: op, singleValue: true } }],
    combinator: 'and',
  },
  options: {},
});
const num = (name, value) => ({ id: id('cfg-' + name), name, value, type: 'number' });
const str = (name, value) => ({ id: id('cfg-' + name), name, value, type: 'string' });

// ---- trigger and set-up ----
add('Royalty Summary Webhook', 'n8n-nodes-base.webhook', 2, [0, 300],
  { httpMethod: 'POST', path: 'royalty-summary', authentication: 'headerAuth', responseMode: 'responseNode', options: {} },
  { webhookId: id('webhook-id') });
add('Config', 'n8n-nodes-base.set', 3.4, [220, 300], {
  assignments: { assignments: [
    str('model', 'claude-haiku-5-5'),
    num('max_tokens', 1500),
    str('bubble_callback_url', 'https://YOUR-APP.bubbleapps.io/version-test/api/1.1/wf/royalty_summary_result'),
    num('minimum_payout_inr', 1000),
    num('payout_window_days', 45),
    num('overdue_after_days', 90),
    num('lock_minutes', 10),
    num('cooldown_minutes', 10),
  ] },
  includeOtherFields: false,
  options: {},
});
code('Validate & Compute', 'validate', [440, 300]);
code('Duplicate Guard', 'dedupe', [660, 300]);
add('Acknowledge Bubble', 'n8n-nodes-base.respondToWebhook', 1.4, [880, 300],
  { respondWith: 'json', responseBody: '={{ $json.ack_response }}', options: { responseCode: '={{ $json.ack_status_code }}' } });

// ---- routing ----
ifNode('Request Valid?', [1100, 300], '={{ $json.valid }}', 'true');
ifNode('Not a Duplicate?', [1320, 160], '={{ $json.duplicate }}', 'false');
add('Duplicate Ignored', 'n8n-nodes-base.noOp', 1, [1540, 300], {});
code('Failure Payload', 'failure', [1320, 460]);

// ---- AI ----
code('Prompt Builder', 'prompt', [1540, 60]);
add('Ask Claude', 'n8n-nodes-base.httpRequest', 4.2, [1760, 60], {
  method: 'POST',
  url: 'https://api.anthropic.com/v1/messages',
  authentication: 'genericCredentialType',
  genericAuthType: 'httpHeaderAuth',
  sendHeaders: true,
  headerParameters: { parameters: [{ name: 'anthropic-version', value: '2023-06-01' }] },
  sendBody: true,
  contentType: 'json',
  specifyBody: 'json',
  jsonBody: '={{ JSON.stringify($json.anthropic_request) }}',
  options: { timeout: 60000 },
}, { retryOnFail: true, maxTries: 2, waitBetweenTries: 3000, onError: 'continueRegularOutput' });
code('Check AI Output', 'check', [1980, 60]);

// ---- callback to Bubble ----
ifNode('Callback Configured?', [2200, 200], '={{ $json.callback_ready }}', 'true');
add('Callback Skipped', 'n8n-nodes-base.noOp', 1, [2420, 340], {});
add('Report to Bubble', 'n8n-nodes-base.httpRequest', 4.2, [2420, 60], {
  method: 'POST',
  url: "={{ $('Config').first().json.bubble_callback_url }}",
  authentication: 'genericCredentialType',
  genericAuthType: 'httpHeaderAuth',
  sendBody: true,
  contentType: 'json',
  specifyBody: 'json',
  jsonBody: '={{ JSON.stringify($json.callback) }}',
  options: { timeout: 15000 },
}, { retryOnFail: true, maxTries: 3, waitBetweenTries: 2000, onError: 'continueErrorOutput' });
code('Release Lock', 'release', [2660, 0]);
code('Release Lock (Bubble unreachable)', 'release', [2660, 200]);
add('Fail Run', 'n8n-nodes-base.stopAndError', 1, [2880, 200], {
  errorMessage: "={{ 'Could not report to Bubble for request_id=' + $('Validate & Compute').first().json.request_id + ': ' + ($json.error && $json.error.message ? $json.error.message : 'unknown error') }}",
});

// ---- notes ----
add('Setup Notes', 'n8n-nodes-base.stickyNote', 1, [0, 520], {
  content: '## Setup\n1. Webhook: Header Auth credential, header `Authorization` = `Bearer <shared secret>`; same secret in Bubble\'s API Connector (private).\n2. Ask Claude: Header Auth credential, header `x-api-key` = your Anthropic key.\n3. Report to Bubble: Header Auth credential, `Authorization` = `Bearer <Bubble API token>`.\n4. Config: replace `bubble_callback_url`. While it contains YOUR-APP the callback is skipped.\n5. Publish the workflow: the duplicate guard only works on the production webhook.',
  height: 300, width: 520, color: 5,
});
add('Contract Notes', 'n8n-nodes-base.stickyNote', 1, [560, 520], {
  content: '## Contract\n**In:** `{request_id, log_id, author:{author_id, name, books:[{book_id, title, stage, publication_date, copies_sold, total_earned, total_paid, total_pending, last_payout_date}]}}`\n**Ack:** 202 accepted / 400 rejected / 200 duplicate / 409 duplicate in progress.\n**Callback:** `{request_id, log_id, author_id, status: Success|Failed, subject, body, error_type, error_message, completed_at}`.\nTotals, statuses and payout dates are computed in code; the model only writes the email.',
  height: 300, width: 520, color: 4,
});

// ---- wiring ----
const link = (from, to, out = 0) => {
  connections[from] ??= { main: [] };
  while (connections[from].main.length <= out) connections[from].main.push([]);
  connections[from].main[out].push({ node: to, type: 'main', index: 0 });
};
const connections = {};
link('Royalty Summary Webhook', 'Config');
link('Config', 'Validate & Compute');
link('Validate & Compute', 'Duplicate Guard');
link('Duplicate Guard', 'Acknowledge Bubble');
link('Acknowledge Bubble', 'Request Valid?');
link('Request Valid?', 'Not a Duplicate?', 0);
link('Request Valid?', 'Failure Payload', 1);
link('Not a Duplicate?', 'Prompt Builder', 0);
link('Not a Duplicate?', 'Duplicate Ignored', 1);
link('Prompt Builder', 'Ask Claude');
link('Ask Claude', 'Check AI Output');
link('Check AI Output', 'Callback Configured?');
link('Failure Payload', 'Callback Configured?');
link('Callback Configured?', 'Report to Bubble', 0);
link('Callback Configured?', 'Callback Skipped', 1);
link('Callback Skipped', 'Release Lock');
link('Report to Bubble', 'Release Lock', 0);
link('Report to Bubble', 'Release Lock (Bubble unreachable)', 1);
link('Release Lock (Bubble unreachable)', 'Fail Run');

const workflow = {
  name: 'BookLeaf Royalty Summary',
  nodes,
  connections,
  active: false,
  settings: { executionOrder: 'v1' },
  pinData: {},
  tags: [],
};
writeFileSync(new URL('royalty-summary.workflow.json', dir), JSON.stringify(workflow, null, 2) + '\n');
console.log(`Built ${nodes.length} nodes -> n8n/royalty-summary.workflow.json`);
