'use strict';

const fs = require('fs');
const { ShopifyGraphQLClient } = require('./graphql-client');
const { fetchAllProducts, fetchProducts, updateDescription } = require('./catalog');
const { auditProducts, DEFAULT_MIN_WORDS } = require('./audit');
const { draftDescription, DEFAULT_MODEL } = require('./ai');
const { sourceHash, richContent } = require('./text');
const { draftsToCsv, parseDraftsCsv, planApply, isApproved } = require('./drafts');
const pkg = require('../package.json');

const HELP = `sapdw - draft better Shopify product descriptions from your product facts, with review

Usage:
  sapdw audit [--query <search>] [--min-words <n>] [--json]
  sapdw draft --out <drafts.csv> [--query <search>] [--min-words <n>] [--limit <n>]
              [--tone <text>] [--language <name>] [--words <n>] [--model <id>] [--no-fallback]
  sapdw apply <drafts.csv> [--write] [--force]
  sapdw --help | --version

Commands:
  audit   List products with missing, thin or duplicate descriptions. Read-only, no AI.
  draft   Have Claude draft descriptions for those products into a CSV. Nothing in the store changes.
  apply   Publish the rows you marked "yes" in the approve column. Dry run unless --write is given.

Options:
  --query <search>   Shopify product search, for example "status:active"
  --min-words <n>    Descriptions shorter than this are thin (default ${DEFAULT_MIN_WORDS})
  --limit <n>        draft: stop after n flagged products
  --tone <text>      draft: for example "plain and friendly"
  --language <name>  draft: for example "German"
  --words <n>        draft: target length (default 90)
  --model <id>       draft: Claude model (default ${DEFAULT_MODEL})
  --no-fallback      draft: do not use the server-side refusal fallback
  --out <file>       draft: CSV file to write
  --json             audit: machine-readable report
  --write            apply: actually update the store
  --force            apply: write even if the product changed, or images/links would be removed

Environment:
  SHOPIFY_STORE_DOMAIN        my-store.myshopify.com
  SHOPIFY_ADMIN_ACCESS_TOKEN  Admin API token (see README for scopes)
  ANTHROPIC_API_KEY           Claude API key (draft only)
`;

const VALUED = new Set(['query', 'min-words', 'limit', 'tone', 'language', 'words', 'model', 'out']);
const SWITCHES = new Set(['json', 'no-fallback', 'write', 'force', 'help', 'version']);

// Unknown options are an error, so a typo such as --wrte never silently changes what runs.
function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      args._.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (VALUED.has(name)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value`);
      args.flags[name] = value;
      i += 1;
    } else if (SWITCHES.has(name)) {
      args.flags[name] = true;
    } else {
      throw new Error(`Unknown option --${name}. Run sapdw --help.`);
    }
  }
  return args;
}

function positive(args, name, fallback) {
  if (args.flags[name] === undefined) return fallback;
  const n = Number(args.flags[name]);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a positive whole number`);
  return n;
}

function shopifyClient(deps) {
  if (deps.shopify) return deps.shopify;
  const { env } = deps;
  if (!env.SHOPIFY_STORE_DOMAIN || !env.SHOPIFY_ADMIN_ACCESS_TOKEN) {
    throw new Error('Set SHOPIFY_STORE_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN first (see README).');
  }
  return new ShopifyGraphQLClient({ shop: env.SHOPIFY_STORE_DOMAIN, accessToken: env.SHOPIFY_ADMIN_ACCESS_TOKEN });
}

function anthropicClient(deps) {
  if (deps.anthropic) return deps.anthropic;
  // Loaded only for `draft`, so the other commands work without any AI credentials.
  const Anthropic = require('@anthropic-ai/sdk');
  const AnthropicClient = Anthropic.default || Anthropic;
  return new AnthropicClient();
}

async function flaggedProducts(args, shopify) {
  const minWords = positive(args, 'min-words', DEFAULT_MIN_WORDS);
  const products = await fetchAllProducts(shopify, { query: args.flags.query || null });
  return { scanned: products.length, flagged: auditProducts(products, { minWords }) };
}

async function runAudit(args, deps) {
  const { scanned, flagged } = await flaggedProducts(args, shopifyClient(deps));
  if (args.flags.json) {
    deps.out(`${JSON.stringify({
      scanned,
      flagged: flagged.map(({ product, words, issues }) => ({ id: product.id, title: product.title, words, issues })),
    }, null, 2)}\n`);
  } else {
    deps.out(`Scanned ${scanned} product(s): ${flagged.length} need a better description.\n`);
    for (const { product, words, issues } of flagged) {
      deps.out(`  ${issues.join(', ').padEnd(18)} ${String(words).padStart(4)} words  ${product.title}\n`);
    }
  }
  return flagged.length ? 1 : 0;
}

async function runDraft(args, deps) {
  const outPath = args.flags.out;
  if (!outPath) throw new Error('draft needs --out <file.csv>');
  const limit = positive(args, 'limit', Infinity);
  const ai = {
    model: args.flags.model || DEFAULT_MODEL,
    fallback: !args.flags['no-fallback'],
    tone: args.flags.tone || null,
    language: args.flags.language || null,
    words: positive(args, 'words', 90),
  };
  const shopify = shopifyClient(deps);
  const anthropic = anthropicClient(deps);
  const todo = (await flaggedProducts(args, shopify)).flagged.slice(0, limit);
  if (!todo.length) {
    deps.out('Nothing to draft: every matching product passes the audit.\n');
    return 0;
  }

  const rows = [];
  const counts = { drafted: 0, check: 0, 'needs-facts': 0 };
  let failed = 0;
  for (const [index, { product, issues }] of todo.entries()) {
    deps.err(`Writing ${index + 1}/${todo.length}: ${product.title}\n`);
    try {
      const result = await draftDescription(anthropic, product, ai);
      counts[result.state] += 1;
      const rich = richContent(product.descriptionHtml);
      const notes = [result.notes, rich.length ? `current description has ${rich.join(', ')}` : ''].filter(Boolean).join('; ');
      rows.push({
        productId: product.id,
        productTitle: product.title,
        issues: issues.join(', '),
        description: result.description,
        notes,
        currentHtml: product.descriptionHtml,
        sourceHash: sourceHash(product),
      });
    } catch (err) {
      failed += 1;
      deps.out(`  not drafted  ${product.title}: ${err.message}\n`);
    }
    // Save after every product, so an interrupted run keeps the work already paid for.
    deps.writeFile(outPath, draftsToCsv(rows));
  }

  deps.out(`Wrote ${rows.length} row(s) to ${outPath}: ${counts.drafted} drafted, ${counts.check} to check, ${counts['needs-facts']} need more facts.\n`);
  if (failed) deps.out(`${failed} product(s) could not be drafted.\n`);
  deps.out(`Review the file, put "yes" in the approve column, then run: sapdw apply ${outPath}\n`);
  return failed ? 1 : 0;
}

async function runApply(args, deps) {
  const file = args._[1];
  if (!file) throw new Error('apply needs a drafts CSV file');
  const { rows, error } = parseDraftsCsv(deps.readFile(file));
  if (error) throw new Error(error);
  const approved = rows.filter(isApproved);
  if (!approved.length) {
    deps.out('No approved rows. Put "yes" in the approve column for the rows you want to publish.\n');
    return 0;
  }

  const shopify = shopifyClient(deps);
  const ids = [...new Set(approved.map((r) => r.product_id).filter((id) => /^gid:\/\/shopify\/Product\/\d+$/.test(id)))];
  const products = await fetchProducts(shopify, ids);
  const plan = planApply(rows, products, { force: Boolean(args.flags.force) });

  for (const item of plan.invalid) deps.out(`  invalid  row ${item.line}  ${item.label}: ${item.reason}\n`);
  for (const item of plan.skip) deps.out(`  skip     row ${item.line}  ${item.label}: ${item.reason}\n`);

  if (!args.flags.write) {
    for (const item of plan.write) deps.out(`  write    row ${item.line}  ${item.label}\n`);
    deps.out(`Dry run: ${plan.write.length} to write, ${plan.skip.length} skipped, ${plan.invalid.length} invalid. Add --write to apply.\n`);
    return plan.invalid.length ? 1 : 0;
  }

  let written = 0;
  let failed = 0;
  for (const item of plan.write) {
    const problem = await updateDescription(shopify, item.productId, item.html);
    if (problem) {
      failed += 1;
      deps.out(`  failed   row ${item.line}  ${item.label}: ${problem}\n`);
    } else {
      written += 1;
      deps.out(`  written  row ${item.line}  ${item.label}\n`);
    }
  }
  deps.out(`Written ${written}, failed ${failed}, skipped ${plan.skip.length}, invalid ${plan.invalid.length}.\n`);
  return failed || plan.invalid.length ? 1 : 0;
}

const COMMANDS = new Map([['audit', runAudit], ['draft', runDraft], ['apply', runApply]]);

async function run(argv, overrides = {}) {
  const deps = {
    env: process.env,
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    readFile: (path) => fs.readFileSync(path, 'utf8'),
    // A byte-order mark makes spreadsheet programs read accented and non-Latin text as UTF-8.
    writeFile: (path, text) => fs.writeFileSync(path, `﻿${text}`),
    ...overrides,
  };
  const args = parseArgs(argv);
  const command = args._[0];
  if (args.flags.version) {
    deps.out(`${pkg.version}\n`);
    return 0;
  }
  if (!command || args.flags.help || command === 'help') {
    deps.out(HELP);
    return 0;
  }
  if (!COMMANDS.has(command)) throw new Error(`Unknown command "${command}". Run sapdw --help.`);
  return COMMANDS.get(command)(args, deps);
}

module.exports = { run, parseArgs };
