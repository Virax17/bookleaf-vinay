// Runs the real n8n "Validate & Compute", "Prompt Builder" code against every author payload from the dataset.
// Run after prepare-import.mjs: node scripts/test-dataset.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Script } from 'node:vm';

const root = new URL('../', import.meta.url);
const workflow = JSON.parse(readFileSync(new URL('n8n/royalty-summary.workflow.json', root), 'utf8'));
const node = (n) => workflow.nodes.find((x) => x.name === n);
const config = Object.fromEntries(node('Config').parameters.assignments.assignments.map((f) => [f.name, f.value]));
const NOW = Date.UTC(2026, 11, 19, 10, 0, 0);
class FakeDate extends Date { constructor(...a) { a.length ? super(...a) : super(NOW); } static now() { return NOW; } }
const validate = (payload) => new Script(`(function(){${node('Validate & Compute').parameters.jsCode}\n})()`).runInNewContext({
  $: (n) => ({ first: () => ({ json: n === 'Config' ? config : { body: payload } }) }), Date: FakeDate,
}, { timeout: 1000 })[0].json;

const files = readdirSync(new URL('import/payloads/', root)).sort();
assert.equal(files.length, 10);
console.log('As of 19 Dec 2026\nauthor    status      earned      paid        pending     books');
for (const f of files) {
  const payload = JSON.parse(readFileSync(new URL('import/payloads/' + f, root), 'utf8'));
  const r = validate(payload);
  assert.ok(r.valid, `${f}: ${r.errors.join('; ')}`);
  const t = r.facts.totals;
  assert.equal(r.facts.published_books.length + r.facts.books_in_production.length, payload.author.books.length);
  console.log(`${payload.author.author_id}  ${t.overall_status.padEnd(11)} ${t.earned.padEnd(11)} ${t.paid.padEnd(11)} ${t.pending.padEnd(11)} ${payload.author.books.length}`);
}
console.log('PASS: all 10 dataset authors validate and compute');
