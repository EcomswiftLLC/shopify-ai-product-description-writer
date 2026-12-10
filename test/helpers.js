'use strict';

// Test doubles: a fake Shopify Admin client holding products in memory, and a fake
// Anthropic client that returns canned structured output.

function product(n = 1, extra = {}) {
  return {
    id: `gid://shopify/Product/${n}`,
    title: 'Canvas Tote Bag',
    descriptionHtml: '',
    productType: 'Bags',
    vendor: 'Acme',
    tags: ['cotton canvas', 'inner pocket'],
    options: [{ name: 'Color', values: ['Natural', 'Black'] }],
    ...extra,
  };
}

function fakeShopify(records, { reject = () => false } = {}) {
  const calls = [];
  return {
    calls,
    records,
    async query(query, variables) {
      calls.push({ query, variables });
      if (query.includes('DescriptionWriterProductsById')) {
        return { nodes: variables.ids.map((id) => records.find((r) => r.id === id) || null) };
      }
      if (query.includes('DescriptionWriterProducts(')) {
        const start = variables.after ? Number(variables.after) : 0;
        const nodes = records.slice(start, start + variables.first).map((r) => ({ ...r }));
        const end = start + nodes.length;
        return { products: { nodes, pageInfo: { hasNextPage: end < records.length, endCursor: String(end) } } };
      }
      if (query.includes('DescriptionWriterUpdate')) {
        const { id, descriptionHtml } = variables.product;
        if (reject(id)) return { productUpdate: { product: null, userErrors: [{ field: ['id'], message: 'Rejected' }] } };
        records.find((r) => r.id === id).descriptionHtml = descriptionHtml;
        return { productUpdate: { product: { id }, userErrors: [] } };
      }
      throw new Error(`Unexpected query: ${query.slice(0, 40)}`);
    },
  };
}

const ANSWER = {
  enough_facts: true,
  description: 'A tote bag in cotton canvas with an inner pocket.\n\n- Cotton canvas\n- Inner pocket\n- Natural or black',
  missing: '',
};

function message(json, extra = {}) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: typeof json === 'string' ? json : JSON.stringify(json) }],
    usage: { input_tokens: 10, output_tokens: 10 },
    ...extra,
  };
}

function fakeAnthropic(respond = () => message(ANSWER)) {
  const requests = [];
  const create = async (request) => {
    requests.push(request);
    return respond(request, requests.length);
  };
  return { requests, messages: { create }, beta: { messages: { create } } };
}

function io() {
  const out = [];
  const files = new Map();
  return {
    files,
    text: () => out.join(''),
    deps: {
      env: {},
      out: (t) => out.push(t),
      err: () => {},
      readFile: (p) => {
        if (!files.has(p)) throw new Error(`no file ${p}`);
        return files.get(p);
      },
      writeFile: (p, t) => files.set(p, t),
    },
  };
}

module.exports = { ANSWER, product, fakeShopify, fakeAnthropic, message, io };
