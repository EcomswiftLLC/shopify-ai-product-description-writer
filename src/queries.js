'use strict';

const PRODUCT_FIELDS = `
  id
  title
  descriptionHtml
  productType
  vendor
  tags
  options { name values }`;

const PRODUCTS = `#graphql
query DescriptionWriterProducts($first: Int!, $after: String, $query: String) {
  products(first: $first, after: $after, query: $query) {
    nodes {${PRODUCT_FIELDS}
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const PRODUCTS_BY_ID = `#graphql
query DescriptionWriterProductsById($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on Product {${PRODUCT_FIELDS}
    }
  }
}`;

const UPDATE_DESCRIPTION = `#graphql
mutation DescriptionWriterUpdate($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product { id }
    userErrors { field message }
  }
}`;

module.exports = { PRODUCTS, PRODUCTS_BY_ID, UPDATE_DESCRIPTION };
