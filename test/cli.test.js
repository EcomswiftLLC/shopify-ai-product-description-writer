'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { run } = require('../src/cli');
const { product, fakeShopify, fakeAnthropic, message, io } = require('./helpers');

const approveAll = (csv) => csv.replace(/\n,gid/g, '\nyes,gid');

async function drafted(records, flags = [], respond) {
  const shopify = fakeShopify(records);
  const anthropic = fakeAnthropic(respond);
  const first = io();
  const code = await run(['draft', '--out', 'd.csv', ...flags], { ...first.deps, shopify, anthropic });
  return { shopify, anthropic, code, csv: first.files.get('d.csv'), text: first.text() };
}

async function apply(shopify, csv, flags = []) {
  const next = io();
  next.files.set('d.csv', csv);
  const code = await run(['apply', 'd.csv', ...flags], { ...next.deps, shopify });
  return { code, text: next.text() };
}

const writes = (shopify) => shopify.calls.filter((c) => c.query.includes('DescriptionWriterUpdate'));

test('audit reads every page and exits 1 when something is flagged', async () => {
  const t = io();
  const records = Array.from({ length: 60 }, (_, i) => product(i + 1));
  const code = await run(['audit'], { ...t.deps, shopify: fakeShopify(records) });
  assert.strictEqual(code, 1);
  assert.match(t.text(), /Scanned 60 product\(s\): 60 need/);
});

test('audit --json exits 0 on a clean catalog', async () => {
  const t = io();
  const code = await run(['audit', '--json'], { ...t.deps, shopify: fakeShopify([product(1, { descriptionHtml: 'word '.repeat(50) })]) });
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(JSON.parse(t.text()).flagged, []);
});

test('draft honours --limit and changes nothing in the store', async () => {
  const { shopify, anthropic, code, csv } = await drafted([product(1), product(2), product(3)], ['--limit', '2']);
  assert.strictEqual(code, 0);
  assert.strictEqual(anthropic.requests.length, 2);
  assert.strictEqual(writes(shopify).length, 0);
  assert.strictEqual(csv.match(/gid:\/\/shopify\/Product\//g).length, 2);
});

test('one failed product does not lose the others', async () => {
  const { code, csv, text } = await drafted([product(1), product(2)], [], (request, n) => (n === 1
    ? message('nope')
    : message({ enough_facts: true, description: 'A tote bag.', missing: '' })));
  assert.strictEqual(code, 1);
  assert.match(text, /not drafted/);
  assert.match(csv, /Product\/2/);
});

test('apply is a dry run until --write, and skips unapproved rows', async () => {
  const { shopify, csv } = await drafted([product(1)]);
  assert.match((await apply(shopify, csv)).text, /No approved rows/);
  const dry = await apply(shopify, approveAll(csv));
  assert.match(dry.text, /Dry run: 1 to write/);
  assert.strictEqual(writes(shopify).length, 0);
  const real = await apply(shopify, approveAll(csv), ['--write']);
  assert.match(real.text, /Written 1, failed 0/);
  assert.match(shopify.records[0].descriptionHtml, /^<p>A tote bag.*<ul><li>Cotton canvas<\/li>/s);
});

test('a product changed after drafting is skipped unless forced', async () => {
  const { shopify, csv } = await drafted([product(1)]);
  shopify.records[0].descriptionHtml = '<p>Edited by hand.</p>';
  assert.match((await apply(shopify, approveAll(csv), ['--write'])).text, /changed after drafting/);
  assert.strictEqual(writes(shopify).length, 0);
  assert.match((await apply(shopify, approveAll(csv), ['--write', '--force'])).text, /Written 1/);
});

test('a description with images is not replaced without --force', async () => {
  const { shopify, csv } = await drafted([product(1, { descriptionHtml: '<p>Bag <img src="a.jpg"></p>' })]);
  assert.match(csv, /current description has images/);
  assert.match((await apply(shopify, approveAll(csv), ['--write'])).text, /images that would be removed/);
  assert.strictEqual(writes(shopify).length, 0);
});

test('an empty draft is invalid and a rejected write is reported', async () => {
  const thin = await drafted([product(1)], [], () => message({ enough_facts: false, description: '', missing: 'material' }));
  const empty = await apply(thin.shopify, approveAll(thin.csv), ['--write']);
  assert.match(empty.text, /new_description is empty/);
  assert.strictEqual(empty.code, 1);

  const { csv } = await drafted([product(1)]);
  const rejecting = fakeShopify([product(1)], { reject: () => true });
  const result = await apply(rejecting, approveAll(csv), ['--write']);
  assert.match(result.text, /failed.*Rejected/);
  assert.strictEqual(result.code, 1);
});

test('mistyped options are errors', async () => {
  const t = io();
  const deps = { ...t.deps, shopify: fakeShopify([]) };
  await assert.rejects(run(['apply', 'd.csv', '--wrte'], deps), /Unknown option/);
  await assert.rejects(run(['audit', '--min-words', '0'], deps), /positive whole number/);
  await assert.rejects(run(['draft'], deps), /--out/);
});
