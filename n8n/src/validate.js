// Validate Bubble's payload and compute every figure, status and date IN CODE.
// The AI later only words the result; it never does arithmetic or date maths.
const cfg = $('Config').first().json;
const raw = $('Royalty Summary Webhook').first().json.body;
const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
const errors = [];

const STAGES = ['Manuscript Received', 'Editing', 'Cover Design', 'Typesetting', 'Proofreading',
  'ISBN Assignment', 'Printing', 'Distribution Setup', 'Published & Live'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY = 86400000;

const text = (v) => (typeof v === 'string' ? v.trim() : (typeof v === 'number' && isFinite(v) ? String(v) : ''));
// Money in paise (integers) so sums never drift; null means "not a valid amount".
const paise = (v) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
const utcDay = (t) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
const parseDay = (v) => {
  const s = text(v);
  if (!s) return { ok: true, t: null };
  const t = Date.parse(s);
  return isNaN(t) ? { ok: false, t: null } : { ok: true, t: utcDay(t) };
};
const group = (s) => (s.length <= 3 ? s : s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + s.slice(-3));
const inr = (p) => '₹' + group(String(Math.floor(p / 100))) + (p % 100 ? '.' + String(p % 100).padStart(2, '0') : '');
const show = (t) => { const d = new Date(t); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
const iso = (t) => new Date(t).toISOString().slice(0, 10);

const today = utcDay(new Date().getTime());
const overdueDays = Number(cfg.overdue_after_days) || 90;
const windowDays = Number(cfg.payout_window_days) || 45;
const minPaise = Math.round((Number(cfg.minimum_payout_inr) || 1000) * 100);

// Royalties are calculated per calendar quarter and paid within `windowDays` of quarter end (Knowledge Base).
function payoutCycle() {
  const y = new Date(today).getUTCFullYear();
  const ends = [];
  for (const yr of [y - 1, y, y + 1]) ends.push(Date.UTC(yr, 2, 31), Date.UTC(yr, 5, 30), Date.UTC(yr, 8, 30), Date.UTC(yr, 11, 31));
  ends.sort((a, b) => a - b);
  const last = ends.filter((e) => e <= today).pop();
  if (today <= last + windowDays * DAY) {
    return { phase: 'payout_window_open', quarter_end: iso(last), quarter_end_display: show(last), pay_by: iso(last + windowDays * DAY), pay_by_display: show(last + windowDays * DAY) };
  }
  const next = ends.find((e) => e > today);
  return { phase: 'between_windows', quarter_end: iso(next), quarter_end_display: show(next), pay_by: iso(next + windowDays * DAY), pay_by_display: show(next + windowDays * DAY) };
}

// ---- request fields ----
const requestId = text(body.request_id);
const logId = text(body.log_id);
if (!requestId) errors.push('request_id is required');
if (!logId) errors.push('log_id is required');
const author = body.author && typeof body.author === 'object' && !Array.isArray(body.author) ? body.author : null;
if (!author) errors.push('author object is required');
const a = author || {};
const authorId = text(a.author_id);
const authorName = text(a.name);
if (!authorId) errors.push('author.author_id is required');
if (!authorName) errors.push('author.name is required');
const books = Array.isArray(a.books) ? a.books : null;
if (!books || books.length === 0) errors.push('author.books must be a non-empty array');

const seen = new Set();
const recs = [];
const sum = { earned: 0, paid: 0, pending: 0, copies: 0 };

(books || []).forEach((b, i) => {
  const at = 'books[' + i + ']';
  if (!b || typeof b !== 'object') { errors.push(at + ' must be an object'); return; }
  const id = text(b.book_id);
  const title = text(b.title);
  if (!id) errors.push(at + '.book_id is required'); else if (seen.has(id)) errors.push(at + '.book_id "' + id + '" is duplicated');
  seen.add(id);
  if (!title) errors.push(at + '.title is required');
  const stage = STAGES.find((s) => s.toLowerCase() === text(b.stage).toLowerCase());
  if (!stage) errors.push(at + '.stage must be one of: ' + STAGES.join(', '));
  const published = stage === 'Published & Live';

  const pub = parseDay(b.publication_date);
  const last = parseDay(b.last_payout_date);
  if (!pub.ok) errors.push(at + '.publication_date is not a valid date');
  if (!last.ok) errors.push(at + '.last_payout_date is not a valid date');
  if (published && pub.ok && pub.t === null) errors.push(at + '.publication_date is required for a published book');

  const earned = paise(b.total_earned ?? 0);
  const paid = paise(b.total_paid ?? 0);
  const pending = paise(b.total_pending ?? 0);
  const copies = b.copies_sold == null || b.copies_sold === '' ? 0 : Number(b.copies_sold);
  if (earned === null || paid === null || pending === null) errors.push(at + ' royalty amounts must be non-negative numbers');
  else if (earned !== paid + pending) errors.push(at + ' (' + id + '): total_earned must equal total_paid + total_pending');
  if (!Number.isInteger(copies) || copies < 0) errors.push(at + '.copies_sold must be a whole number');
  if (!stage || earned === null || paid === null || pending === null || !pub.ok || !last.ok) return;

  // Status rules from the brief: green / yellow / red for published books, separate state for production.
  let status;
  let daysSincePayout = last.t === null ? null : Math.floor((today - last.t) / DAY);
  if (!published) status = 'in_production';
  else if (earned === 0) status = 'no_royalties_yet';
  else if (pending === 0) status = 'fully_paid';
  else if (daysSincePayout !== null) status = daysSincePayout > overdueDays ? 'overdue' : 'pending';
  else status = pub.t !== null && Math.floor((today - pub.t) / DAY) > overdueDays ? 'overdue' : 'pending';

  recs.push({
    title, status, stage, published,
    copies_sold: copies,
    total_earned: inr(earned), total_paid: inr(paid), total_pending: inr(pending),
    last_payout: last.t === null ? null : show(last.t),
    days_since_last_payout: daysSincePayout,
  });
  sum.earned += earned; sum.paid += paid; sum.pending += pending; sum.copies += copies;
});

const valid = errors.length === 0;
const rank = ['overdue', 'pending', 'fully_paid', 'no_royalties_yet', 'in_production'];
const overall = rank.find((s) => recs.some((r) => r.status === s)) || 'no_royalties_yet';
const url = String(cfg.bubble_callback_url || '');
const facts = {
  as_of: show(today),
  author_name: authorName,
  author_first_name: authorName.split(/\s+/)[0] || authorName,
  published_books: recs.filter((r) => r.published),
  books_in_production: recs.filter((r) => !r.published).map((r) => ({ title: r.title, current_stage: r.stage })),
  totals: {
    copies_sold: sum.copies,
    earned: inr(sum.earned), paid: inr(sum.paid), pending: inr(sum.pending),
    pending_is_zero: sum.pending === 0,
    overall_status: overall,
  },
  payout: {
    minimum_payout: inr(minPaise),
    pending_is_below_minimum: sum.pending > 0 && sum.pending < minPaise,
    cycle: payoutCycle(),
  },
};

return [{
  json: {
    valid, errors, request_id: requestId || null, log_id: logId || null, author_id: authorId || null,
    facts, callback_ready: url.startsWith('https://') && !url.includes('YOUR-APP'),
    ack_status_code: valid ? 202 : 400,
    ack_response: valid
      ? { status: 'accepted', request_id: requestId, log_id: logId }
      : { status: 'rejected', request_id: requestId || null, log_id: logId || null, errors },
  },
}];
