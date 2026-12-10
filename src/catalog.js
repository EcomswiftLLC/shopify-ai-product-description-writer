'use strict';

const { PRODUCTS, PRODUCTS_BY_ID, UPDATE_DESCRIPTION } = require('./queries');

const PAGE_SIZE = 50;

// Every product matching the search. Duplicate detection needs the whole set.
async function fetchAllProducts(client, { query = null } = {}) {
  const all = [];
  let after = null;
  do {
    const data = await client.query(PRODUCTS, { first: PAGE_SIZE, after, query });
    all.push(...data.products.nodes);
    after = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor : null;
  } while (after);
  return all;
}

async function fetchProducts(client, ids) {
  const byId = new Map();
  for (let i = 0; i < ids.length; i += PAGE_SIZE) {
    const data = await client.query(PRODUCTS_BY_ID, { ids: ids.slice(i, i + PAGE_SIZE) });
    for (const node of data.nodes) if (node && node.id) byId.set(node.id, node);
  }
  return byId;
}

// Returns null on success, or the error message.
async function updateDescription(client, id, descriptionHtml) {
  try {
    const data = await client.query(UPDATE_DESCRIPTION, { product: { id, descriptionHtml } });
    const errors = data.productUpdate.userErrors;
    return errors.length ? errors.map((e) => e.message).join('; ') : null;
  } catch (err) {
    return err.message;
  }
}

module.exports = { fetchAllProducts, fetchProducts, updateDescription };
