'use strict';

const { htmlToText, countWords } = require('./text');

const DEFAULT_MIN_WORDS = 40;

// Flags each product as missing, thin or duplicate. Products with no problem are left out.
function auditProducts(products, { minWords = DEFAULT_MIN_WORDS } = {}) {
  const texts = products.map((p) => htmlToText(p.descriptionHtml));
  const keyOf = (text) => text.toLowerCase().replace(/\s+/g, ' ').trim();
  const counts = new Map();
  for (const text of texts) if (text) counts.set(keyOf(text), (counts.get(keyOf(text)) || 0) + 1);

  return products.map((product, i) => {
    const text = texts[i];
    const words = countWords(text);
    const issues = [];
    if (!words) issues.push('missing');
    else {
      if (words < minWords) issues.push('thin');
      if (counts.get(keyOf(text)) > 1) issues.push('duplicate');
    }
    return { product, words, issues };
  }).filter((r) => r.issues.length);
}

module.exports = { auditProducts, DEFAULT_MIN_WORDS };
