# shopify-ai-product-description-writer

Find the Shopify products with missing, thin or copied descriptions, have Claude draft new ones from the facts already on the product, review them in a CSV, then publish only the rows you approved.

We built this because catalogs fill up with blank and one-line descriptions, and a bulk AI rewrite can quietly invent a material, a size or a warranty. Here the draft is built from your product data, doubtful details are flagged by code, and nothing goes live without your "yes".

**Free audit for your own store while you're here:** [audit.ecomswiftllc.com](https://audit.ecomswiftllc.com/?utm_source=github&utm_medium=repo&utm_campaign=shopify-ai-product-description-writer) checks SEO, speed, CRO and AI visibility in one pass.

## Example

The output below comes from a three-product sample catalog with a mock store and canned model answers. `sapdw audit` is read-only and needs no AI key:

```
$ sapdw audit
Scanned 3 product(s): 3 need a better description.
  missing               0 words  Canvas Tote Bag
  thin                  2 words  Linen Market Bag
  missing               0 words  Mystery Item
```

Draft into a CSV:

```
$ sapdw draft --out drafts.csv
Writing 1/3: Canvas Tote Bag
Writing 2/3: Linen Market Bag
Writing 3/3: Mystery Item
Wrote 3 row(s) to drafts.csv: 1 drafted, 1 to check, 1 need more facts.
Review the file, put "yes" in the approve column, then run: sapdw apply drafts.csv
```

The last two rows are the point of the tool. The sample answer for the linen bag added a size and a feature that appear nowhere on the product, so the row says:

```
check: numbers not in the product facts: 40; claims not in the product facts: waterproof
```

The third product had nothing to write from, so it got no description, only a note saying what to add. Approve the good row and preview:

```
$ sapdw apply drafts.csv
  write    row 2  Canvas Tote Bag
Dry run: 1 to write, 0 skipped, 0 invalid. Add --write to apply.
```

[`examples/drafts.sample.csv`](examples/drafts.sample.csv) is the draft file from this run.

If your own audit lists more products than you expected, descriptions are probably not the only gap. The [free store audit](https://audit.ecomswiftllc.com/?utm_source=github&utm_medium=repo&utm_campaign=shopify-ai-product-description-writer) looks at the rest of the page.

## Features

- **Description audit, no AI needed.** Missing, shorter than 40 words (adjustable), or identical to another product. Exit code `1` when any are found, so it works as a scheduled or CI check.
- **Facts only.** Claude gets the title, type, vendor, tags, option values and current description, and is told to add nothing else.
- **Says when it can't.** Products with too little information get a note about what is missing instead of filler.
- **Flags doubtful details.** Numbers, materials and promise wording (waterproof, organic, warranty, free shipping and so on) that are not in the product facts are marked `check`.
- **A human approves every change.** `apply` touches only rows with `yes` in the `approve` column, and is a dry run until you add `--write`.
- **No stale writes.** If the product changed after drafting, the row is skipped.
- **Protects rich descriptions.** A description containing images, tables, video, embeds or links is not replaced unless you pass `--force`.
- **No injected markup.** Drafts are plain text. The tool builds the paragraphs and bullet lists and escapes everything else.
- **Keeps the old text.** The CSV holds each product's previous HTML.

## Installation

```bash
npm install -g github:EcomswiftLLC/shopify-ai-product-description-writer
sapdw --help
```

Or from a clone:

```bash
git clone https://github.com/EcomswiftLLC/shopify-ai-product-description-writer.git
cd shopify-ai-product-description-writer
npm install
node bin/sapdw.js --help
```

Requires Node.js 18+. The only dependency is the official Anthropic SDK (`@anthropic-ai/sdk`), used by `draft`.

### Credentials

You need an Admin API access token for your store, from a custom app with these scopes:

| Scope | Needed for |
| --- | --- |
| `read_products` | `audit`, `draft`, `apply` |
| `write_products` | `apply --write` |

For `draft`, create an API key in the [Claude Console](https://platform.claude.com/).

```bash
export SHOPIFY_STORE_DOMAIN=my-store.myshopify.com
export SHOPIFY_ADMIN_ACCESS_TOKEN=shpat_xxxxxxxxxxxxxxxxxxxxxxxxxxxx
export ANTHROPIC_API_KEY=sk-ant-xxxxxxxx      # draft only
```

In PowerShell, use `$env:SHOPIFY_STORE_DOMAIN = "my-store.myshopify.com"` and the same form for the other two.

## Usage

```
sapdw audit [--query <search>] [--min-words <n>] [--json]
sapdw draft --out <drafts.csv> [--query <search>] [--min-words <n>] [--limit <n>]
            [--tone <text>] [--language <name>] [--words <n>] [--model <id>] [--no-fallback]
sapdw apply <drafts.csv> [--write] [--force]
```

| Option | Command | What it does |
| --- | --- | --- |
| `--query` | audit, draft | Shopify product search, for example `status:active` |
| `--min-words` | audit, draft | Below this a description counts as thin, default 40 |
| `--limit` | draft | Stop after this many flagged products |
| `--tone` | draft | For example `"plain and friendly"` |
| `--language` | draft | Write in this language |
| `--words` | draft | Target length, default 90 |
| `--model` | draft | Claude model id, default `claude-opus-5-5` |
| `--no-fallback` | draft | Turn off the server-side refusal fallback |
| `--json` | audit | Machine-readable report |
| `--write` | apply | Actually update the store |
| `--force` | apply | Write even if the product changed, or images or links would be removed |

Start with `sapdw draft --out drafts.csv --limit 10` and read the results before running the whole catalog.

In the CSV, edit `new_description` freely. A blank line starts a new paragraph and lines beginning with `- ` become a bullet list. Duplicate detection compares the products your `--query` returns.

### Cost and privacy

`draft` makes one Claude request per flagged product. `audit` and `apply` make none. Check current prices on [Anthropic's pricing page](https://www.anthropic.com/pricing); `--model claude-sonnet-5-5` or `--model claude-haiku-5-5` costs less than the default.

`draft` sends each flagged product's title, type, vendor, tags, option values and description text to Anthropic. It sends no customer or order data. The CSV contains your store's product text, so treat it accordingly.

### As a library

```js
const Anthropic = require('@anthropic-ai/sdk');
const {
  ShopifyGraphQLClient,
  fetchAllProducts,
  auditProducts,
  draftDescription,
} = require('shopify-ai-product-description-writer');

async function main() {
  const shopify = new ShopifyGraphQLClient({
    shop: process.env.SHOPIFY_STORE_DOMAIN,
    accessToken: process.env.SHOPIFY_ADMIN_ACCESS_TOKEN,
  });
  const anthropic = new (Anthropic.default || Anthropic)();
  const flagged = auditProducts(await fetchAllProducts(shopify, { query: 'status:active' }));

  for (const { product } of flagged.slice(0, 3)) {
    console.log(product.title, await draftDescription(anthropic, product));
  }
}

main();
```

## What it does NOT do

- **Doesn't prove a draft is true.** The checks cover digits and a fixed list of English claim words. A wrong detail written in other words ("two pockets", "shrugs off rain") passes. Read every draft before approving it.
- **Doesn't check claims in other languages.** With `--language`, only the number check is reliable.
- **Doesn't look at product images, variants' prices or metafields.** Only the facts listed above.
- **Doesn't judge quality or promise rankings or sales.** The audit measures length and exact repeats.
- **Doesn't find near-duplicates.** Only identical text, ignoring case and spacing.
- **Doesn't restore old descriptions for you.** The previous HTML is in the `current_html` column to paste back. Very long descriptions can exceed a spreadsheet cell limit, so keep an untouched copy of the CSV.
- **Doesn't touch SEO titles, meta descriptions or collections.**
- **Has not been run against a live store or the live Claude API.** The tests use a mock Shopify client and canned model answers, plus one check of the request the Anthropic SDK builds. The GraphQL operations were validated against the 2026-07 Admin API schema. Try it on a few products first.

## FAQ

**Doesn't Shopify already write descriptions?**
Shopify's admin has its own AI writing help for one product at a time. Use it if that fits. This tool is for finding the weak descriptions across a catalog and reviewing the rewrites in one file.

**Why did a product get no description?**
There was not enough on it to write from. Add the material, size or use to the product (tags or a rough description are enough) and draft again.

**A flag is wrong. What now?**
Flags are warnings, not blocks. If the detail is true, approve the row anyway.

**Wondering whether your product pages give shoppers and search engines enough to work with?** The [free store audit](https://audit.ecomswiftllc.com/?utm_source=github&utm_medium=repo&utm_campaign=shopify-ai-product-description-writer) is a quick way to find out, and [our free Shopify tools](https://www.ecomswiftllc.com/free-tools) cover more of the checklist.

## Related Shopify tools

- [`shopify-ai-seo-meta-writer`](https://github.com/Ecom-Swift-LLC/shopify-ai-seo-meta-writer): the same draft, review and apply workflow for SEO titles and meta descriptions.
- [`shopify-ai-alt-text-writer`](https://github.com/Ecom-Swift-LLC/shopify-ai-alt-text-writer): alt text for product images.
- [`shopify-ai-metafield-filler`](https://github.com/Ecom-Swift-LLC/shopify-ai-metafield-filler): fills empty metafields from what the product text states.
- [`shopify-ai-product-translator`](https://github.com/Ecom-Swift-LLC/shopify-ai-product-translator): translations with the same review step.
- [`shopify-product-csv-linter`](https://github.com/EcomswiftLLC/shopify-product-csv-linter): checks product import files before you upload them.

## Contributing

Issues and pull requests are welcome, especially invented details the checks miss.

```bash
npm install
npm test
```

## Roadmap

- Metafields as an extra source of facts.
- A `restore` command that reads `current_html`.
- Collection descriptions.

## License

MIT © Ecom Swift LLC

---

Want your product pages cleaned up across the whole store? [Get a free store audit](https://audit.ecomswiftllc.com/?utm_source=github&utm_medium=repo&utm_campaign=shopify-ai-product-description-writer) (SEO, speed, CRO, AI visibility) or browse our other [free Shopify tools](https://www.ecomswiftllc.com/free-tools). We're **Ecom Swift LLC**, a Shopify Partner Agency: [www.ecomswiftllc.com](https://www.ecomswiftllc.com).
