'use strict';

const { parseCsv, toCsv } = require('./csv');
const { sourceHash, textToHtml, richContent } = require('./text');

const COLUMNS = ['approve', 'product_id', 'product_title', 'issues', 'new_description', 'notes', 'current_html', 'source_hash'];

// A cell starting with one of these runs as a formula in spreadsheet programs. An
// apostrophe is added on the way out and removed on the way back.
const FORMULA = /^[=+\-@\t\r]/;
const guard = (value) => (FORMULA.test(value) ? `'${value}` : value);
const unguard = (value) => (value.startsWith("'") && FORMULA.test(value.slice(1)) ? value.slice(1) : value);

function draftsToCsv(rows) {
  const body = rows.map((r) => [
    '', r.productId, r.productTitle, r.issues, r.description, r.notes, r.currentHtml, r.sourceHash,
  ].map((cell) => guard(String(cell ?? ''))));
  return toCsv([COLUMNS, ...body]);
}

function parseDraftsCsv(text) {
  const [header, ...lines] = parseCsv(text);
  if (!header) return { rows: [], error: 'The file is empty.' };
  const names = header.map((h) => h.trim().toLowerCase());
  const absent = COLUMNS.filter((c) => !names.includes(c));
  if (absent.length) {
    return { rows: [], error: `Missing column(s): ${absent.join(', ')}. Keep the comma-separated layout when saving.` };
  }
  const rows = lines.map((cols, i) => {
    const row = { line: i + 2 };
    names.forEach((name, c) => {
      row[name] = unguard(cols[c] ?? '').trim();
    });
    return row;
  });
  return { rows, error: null };
}

const isApproved = (row) => ['yes', 'y', 'true'].includes(String(row.approve).toLowerCase());

// Compares approved rows with the live store. Nothing is written here.
function planApply(rows, products, { force = false } = {}) {
  const seen = new Set();
  const plan = { write: [], skip: [], invalid: [] };

  for (const row of rows.filter(isApproved)) {
    const label = row.product_title || row.product_id;
    const reject = (list, reason) => plan[list].push({ line: row.line, label, reason });
    const product = products.get(row.product_id);
    if (!product) {
      reject('invalid', 'product not found');
    } else if (seen.has(row.product_id)) {
      reject('invalid', 'a second approved row for the same product');
    } else {
      seen.add(row.product_id);
      const html = textToHtml(row.new_description);
      const rich = richContent(product.descriptionHtml);
      if (!html) {
        reject('invalid', 'new_description is empty');
      } else if (!force && sourceHash(product) !== row.source_hash) {
        reject('skip', 'the product changed after drafting (--force to write anyway)');
      } else if (!force && rich.length) {
        reject('skip', `the current description has ${rich.join(', ')} that would be removed (--force to replace)`);
      } else {
        plan.write.push({ line: row.line, label, productId: row.product_id, html });
      }
    }
  }
  return plan;
}

module.exports = { COLUMNS, draftsToCsv, parseDraftsCsv, isApproved, planApply };
