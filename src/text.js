'use strict';

const crypto = require('crypto');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', times: 'x', deg: '°' };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
    if (body[0] !== '#') return ENTITIES[body.toLowerCase()] ?? match;
    const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

function htmlToText(html) {
  const stripped = String(html || '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|ul|ol|table)>|<br\s*\/?>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' ')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(stripped)
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

const countWords = (text) => (String(text).match(/[\p{L}\p{N}]+(['’.-][\p{L}\p{N}]+)*/gu) || []).length;

// The facts a new description may be built from.
function productFacts(product) {
  const options = (product.options || [])
    .filter((o) => !(o.name === 'Title' && o.values.length === 1 && o.values[0] === 'Default Title'))
    .map((o) => `${o.name}: ${o.values.join(', ')}`);
  const description = htmlToText(product.descriptionHtml);
  return [
    `Title: ${product.title}`,
    product.productType ? `Product type: ${product.productType}` : null,
    product.vendor ? `Vendor: ${product.vendor}` : null,
    product.tags && product.tags.length ? `Tags: ${product.tags.join(', ')}` : null,
    options.length ? `Options: ${options.join('; ')}` : null,
    description ? `Current description:\n${description}` : null,
  ].filter(Boolean).join('\n');
}

// Changes whenever anything a draft was based on changes, including markup only.
const sourceHash = (product) => `h${crypto.createHash('sha256')
  .update(`${productFacts(product)}\n${product.descriptionHtml || ''}`)
  .digest('hex').slice(0, 16)}`;

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Plain text to HTML: blank lines separate blocks, lines starting "- " become a list.
// Everything is escaped, so neither the model nor the CSV can add markup.
function textToHtml(text) {
  const html = [];
  let paragraph = [];
  let items = [];
  const flush = () => {
    if (paragraph.length) html.push(`<p>${escapeHtml(paragraph.join(' '))}</p>`);
    if (items.length) html.push(`<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>`);
    paragraph = [];
    items = [];
  };
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (bullet) {
      if (paragraph.length) flush();
      items.push(bullet[1]);
    } else {
      if (items.length) flush();
      paragraph.push(line);
    }
  }
  flush();
  return html.join('\n');
}

// Content a text-only rewrite would silently delete.
function richContent(html) {
  const found = [...String(html || '').matchAll(/<(img|table|iframe|video|a)\b/gi)].map((m) => m[1].toLowerCase());
  const names = { img: 'images', table: 'tables', iframe: 'embeds', video: 'video', a: 'links' };
  return [...new Set(found)].map((tag) => names[tag]);
}

module.exports = { htmlToText, countWords, productFacts, sourceHash, textToHtml, richContent };
