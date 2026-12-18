'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const brand = require('../src/content/brand');
const { fmtRand } = require('../src/app');
const { setup } = require('./helpers');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');

let ctx;
before(async () => { ctx = await setup(); });
after(() => ctx.pool.end());

test('the stylesheet uses exactly the brand colours from src/content/brand.js', () => {
  for (const c of brand.core) assert.match(css, new RegExp(`${c.token}: ${c.hex};`), c.name);
  for (const d of brand.derived) {
    const value = d.value.replace(/[().]/g, (ch) => `\\${ch}`);
    assert.match(css, new RegExp(`${d.token}: ${value};`), d.name);
  }
  for (const s of brand.status.filter((x) => x.name !== 'Information')) assert.ok(css.includes(s.hex), s.name);
});

test('every swatch on the brand page has a CSS class (no inline styles are allowed by the CSP)', () => {
  for (const t of [...brand.core, ...brand.derived].map((x) => x.token)) assert.ok(css.includes(`.sw${t.slice(1)} {`), t);
});

test('the brand page shows the brand in plain words', async () => {
  const res = await request(ctx.app).get('/brand');
  assert.equal(res.status, 200);
  for (const c of brand.core) {
    assert.ok(res.text.includes(c.name), c.name);
    assert.ok(res.text.includes(c.hex), c.hex);
  }
  for (const heading of ['Four core colours', 'Montserrat, in four weights', 'How Axiom writes', 'Usable by everyone']) assert.ok(res.text.includes(heading), heading);
  assert.ok(!/style="/.test(res.text), 'no inline style attributes');
  assert.ok(!/<script>/.test(res.text), 'no inline scripts');
});

test('rand amounts follow the brand: R 1 499.50', () => {
  assert.equal(fmtRand(1499.5), 'R 1 499.50');
  assert.equal(fmtRand(1234567), 'R 1 234 567.00');
  assert.equal(fmtRand(0), 'R 0.00');
});

test('every page template has a skip link target and a labelled language', async () => {
  for (const p of ['/', '/brand', '/privacy', '/login']) {
    const res = await request(ctx.app).get(p);
    assert.match(res.text, /<html lang="en-ZA" data-bs-theme="dark">/);
    assert.match(res.text, /<main id="main"/);
  }
});
