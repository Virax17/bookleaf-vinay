// Turns data/bookleaf_sample_data.json into Bubble-ready CSVs and per-author n8n payloads,
// after checking the data against the rules in bubble-schema.md. Run: node scripts/prepare-import.mjs
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const data = JSON.parse(readFileSync(new URL('data/bookleaf_sample_data.json', root), 'utf8'));
const out = (p, s) => writeFileSync(new URL(p, root), s);
mkdirSync(new URL('import/payloads/', root), { recursive: true });

const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  const s = Array.isArray(v) ? v.join(', ') : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const csv = (cols, rows) => [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n';
// "In Production - Cover Design" -> "Cover Design" (ProductionStage option set)
const stageOf = (s) => (s.startsWith('In Production - ') ? s.slice('In Production - '.length) : s);

const authors = [], books = [], records = [], payouts = [], payloads = {};
for (const a of data.authors) {
  authors.push({ author_id: a.author_id, name: a.name, email: a.email, phone: a.phone, city: a.city, joined_date: a.joined_date });
  payloads[a.author_id] = { author_id: a.author_id, name: a.name, books: [] };
  for (const b of a.books) {
    assert.equal(b.total_royalty_earned, b.royalty_paid + b.royalty_pending, `${b.book_id}: earned != paid + pending`);
    const stage = stageOf(b.status);
    books.push({ book_id: b.book_id, author_id: a.author_id, title: b.title, isbn: b.isbn, genre: b.genre, publication_date: b.publication_date,
      stage, mrp: b.mrp, royalty_per_copy: b.author_royalty_per_copy, print_partner: b.print_partner, available_on: b.available_on });
    records.push({ book_id: b.book_id, author_id: a.author_id, copies_sold: b.total_copies_sold, total_earned: b.total_royalty_earned,
      total_paid: b.royalty_paid, total_pending: b.royalty_pending, last_payout_date: b.last_royalty_payout_date });
    if (b.last_royalty_payout_date) payouts.push({ book_id: b.book_id, author_id: a.author_id, payout_date: b.last_royalty_payout_date, amount: '',
      note: 'Seeded from last_royalty_payout_date; amount unknown' });
    payloads[a.author_id].books.push({ book_id: b.book_id, title: b.title, stage, publication_date: b.publication_date ?? '', copies_sold: b.total_copies_sold,
      total_earned: b.total_royalty_earned, total_paid: b.royalty_paid, total_pending: b.royalty_pending, last_payout_date: b.last_royalty_payout_date ?? '' });
  }
}

// Sanity checks from bubble-schema.md section 8
assert.deepEqual([authors.length, books.length, records.length, payouts.length], [10, 18, 18, 12]);
const totals = (id) => records.filter((r) => r.author_id === id).reduce((t, r) => ({ e: t.e + r.total_earned, p: t.p + r.total_paid, n: t.n + r.total_pending }), { e: 0, p: 0, n: 0 });
assert.deepEqual(totals('AUTH001'), { e: 19908, p: 16338, n: 3570 });
const withPending = authors.filter((a) => totals(a.author_id).n > 0);
assert.equal(withPending.length, 9);
assert.ok(!withPending.some((a) => a.name === 'Farhan Sheikh'));

out('import/authors.csv', csv(['author_id', 'name', 'email', 'phone', 'city', 'joined_date'], authors));
out('import/books.csv', csv(['book_id', 'author_id', 'title', 'isbn', 'genre', 'publication_date', 'stage', 'mrp', 'royalty_per_copy', 'print_partner', 'available_on'], books));
out('import/royalty_records.csv', csv(['book_id', 'author_id', 'copies_sold', 'total_earned', 'total_paid', 'total_pending', 'last_payout_date'], records));
out('import/payouts.csv', csv(['book_id', 'author_id', 'payout_date', 'amount', 'note'], payouts));
for (const [id, a] of Object.entries(payloads)) out(`import/payloads/${id}.json`, JSON.stringify({ request_id: `req-${id}`, log_id: `log-${id}`, author: a }, null, 2) + '\n');
console.log(`OK: ${authors.length} authors, ${books.length} books, ${records.length} royalty records, ${payouts.length} payouts, ${Object.keys(payloads).length} n8n payloads -> import/`);
