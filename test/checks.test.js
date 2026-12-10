'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { checkDraft } = require('../src/checks');
const { auditProducts } = require('../src/audit');
const { textToHtml, richContent, htmlToText } = require('../src/text');
const { draftsToCsv, parseDraftsCsv } = require('../src/drafts');
const { product } = require('./helpers');

test('invented numbers and claims are flagged', () => {
  const facts = 'Title: Tote\nTags: cotton';
  assert.deepStrictEqual(checkDraft('A cotton tote.', facts), []);
  assert.match(checkDraft('A waterproof tote, 38 cm wide.', facts).join(';'), /38.*waterproof/);
  assert.match(checkDraft('A leather tote with a lifetime warranty.', facts).join(';'), /warranty, lifetime, leather/);
});

test('claims and numbers stated in the facts pass', () => {
  assert.deepStrictEqual(checkDraft('Waterproof, holds 1,000 ml.', 'Waterproof bottle 1000 ml'), []);
});

test('claim words match whole words only', () => {
  assert.deepStrictEqual(checkDraft('A cloak for secure storage.', 'Title: Cloak'), []);
});

test('audit flags missing, thin and duplicate descriptions', () => {
  const long = `<p>${'word '.repeat(50)}</p>`;
  const result = auditProducts([
    product(1),
    product(2, { descriptionHtml: '<p>Nice bag</p>' }),
    product(3, { descriptionHtml: long }),
    product(4, { descriptionHtml: long }),
    product(5, { descriptionHtml: `<p>${'other '.repeat(50)}</p>` }),
  ]);
  assert.deepStrictEqual(result.map((r) => r.issues), [['missing'], ['thin'], ['duplicate'], ['duplicate']]);
});

test('text becomes escaped HTML paragraphs and lists', () => {
  assert.strictEqual(
    textToHtml('A <b>bag</b> & more.\n\n- One\n- Two\nAfter.'),
    '<p>A &lt;b&gt;bag&lt;/b&gt; &amp; more.</p>\n<ul><li>One</li><li>Two</li></ul>\n<p>After.</p>',
  );
  assert.strictEqual(textToHtml('  \n '), '');
});

test('rich content is named', () => {
  assert.deepStrictEqual(richContent('<p><a href="x">y</a><img src="z"></p><abbr>a</abbr>'), ['links', 'images']);
  assert.strictEqual(htmlToText('<p>A&nbsp;&amp; B</p>'), 'A & B');
});

test('CSV round trip keeps lists, quotes and formula-like cells', () => {
  const csv = draftsToCsv([{ productId: 'p', productTitle: '=HYPERLINK("x")', issues: 'thin', description: '- One\n- "Two", three', notes: '', currentHtml: '<p>x</p>', sourceHash: 'h1' }]);
  assert.match(csv, /'=HYPERLINK/);
  const { rows, error } = parseDraftsCsv(csv);
  assert.strictEqual(error, null);
  assert.strictEqual(rows[0].product_title, '=HYPERLINK("x")');
  assert.strictEqual(rows[0].new_description, '- One\n- "Two", three');
  assert.match(parseDraftsCsv('a,b\n1,2').error, /Missing column/);
});
