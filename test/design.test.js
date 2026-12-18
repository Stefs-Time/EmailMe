'use strict';
// The design system: every page renders, the token tables match the stylesheet, and the pages obey the same
// content security policy as the rest of the app (no inline styles, no inline scripts).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const request = require('supertest');
const design = require('../src/content/design');
const brand = require('../src/content/brand');
const { setup } = require('./helpers');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');
const css = read('public', 'css', 'app.css');
const motionCss = read('public', 'css', 'motion.css');
const chartsCss = read('public', 'css', 'charts.css');

let ctx;
before(async () => { ctx = await setup(); });
after(() => ctx.pool.end());

test('every design token in src/content/design.js is in the stylesheet with the same value', () => {
  for (const t of [...design.spacing, ...design.radius, ...design.timing, ...design.easing]) {
    assert.ok(css.includes(`${t.token}: ${t.value};`), `${t.token}: ${t.value}`);
  }
  for (const s of design.series) {
    assert.ok(css.includes(`${s.token}: ${s.hex};`), s.token);
    assert.ok(css.includes(`.sw${s.token.slice(1)} {`), `swatch for ${s.token}`);
    const n = s.token.slice(-1);
    for (const kind of ['fill', 'stroke', 'bg']) assert.ok(chartsCss.includes(`.ax-${kind}-${n} {`), `.ax-${kind}-${n}`);
  }
});

test('chart series colours stay clear of the status colours', () => {
  const status = brand.status.map((s) => s.hex.toUpperCase());
  for (const s of design.series) assert.ok(!status.includes(s.hex.toUpperCase()), s.hex);
  assert.equal(design.series.length, 6);
});

test('every button the design system lists has its class in the stylesheet or in Bootstrap', () => {
  for (const b of design.buttons) {
    const cls = b.cls.split(' ')[1];
    assert.ok(css.includes(`.${cls} {`), cls);
  }
});

test('the design system overview and every page render, linked from the navigation', async () => {
  const hub = await request(ctx.app).get('/design');
  assert.equal(hub.status, 200);
  for (const p of design.pages) {
    assert.ok(hub.text.includes(`href="/design/${p.slug}"`), `overview links to ${p.slug}`);
    const res = await request(ctx.app).get(`/design/${p.slug}`);
    assert.equal(res.status, 200, p.slug);
    assert.ok(res.text.includes(`<h1 class="ax-title mb-2">${p.title}</h1>`), `${p.slug} heading`);
    assert.match(res.text, /aria-current="page"/, `${p.slug} marks the current page`);
    assert.equal(/charts\.js/.test(res.text), Boolean(p.charts), `${p.slug} loads the chart script only when it needs it`);
  }
  assert.equal((await request(ctx.app).get('/design/nothing-here')).status, 404);
});

test('design pages keep to the content security policy: no inline styles, scripts or event handlers', async () => {
  for (const slug of ['', ...design.pages.map((p) => `/${p.slug}`)]) {
    const res = await request(ctx.app).get(`/design${slug}`);
    assert.ok(!/\sstyle="/.test(res.text), `${slug}: inline style attribute`);
    assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/.test(res.text), `${slug}: inline script`);
    assert.ok(!/\son[a-z]+="/.test(res.text), `${slug}: inline event handler`);
    assert.match(res.headers['content-security-policy'], /script-src 'self'/);
  }
});

test('each flow page explains what the flow means, when to use it and when not to', async () => {
  for (const key of Object.keys(design.flows)) {
    const flow = design.flows[key];
    const res = await request(ctx.app).get(`/design/${key}`);
    assert.ok(res.text.includes(flow.means), `${key}: meaning`);
    assert.match(res.text, /Use it for/);
    assert.match(res.text, /Don&#39;t use it for|Don't use it for/);
    assert.ok(flow.use.length >= 2 && flow.avoid.length >= 2 && flow.how.length >= 2, key);
  }
});

test('every construct and destroy type shown on the pages exists in the motion script', () => {
  const js = read('public', 'js', 'motion.js');
  for (const t of design.constructTypes) assert.match(js, new RegExp(`\\n    ${t.type}\\(el`), `construct: ${t.type}`);
  for (const t of design.destroyTypes) assert.match(js, new RegExp(`\\n    ${t.type}\\(el`), `destroy: ${t.type}`);
});

test('motion respects a device that asks for less of it, and pages work without scripts', () => {
  assert.match(motionCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(chartsCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(read('public', 'js', 'motion.js'), /prefers-reduced-motion: reduce/);
  // Reveal content is hidden only under html.ax-js, which boot.js sets; with scripts off it is simply visible.
  for (const rule of motionCss.match(/^[^\n{]*\[data-ax-reveal[^{]*\{[^}]*opacity: 0/gm) || []) assert.match(rule, /^\.ax-js /, rule);
  assert.match(read('public', 'js', 'boot.js'), /classList\.add\('ax-js'\)/);
});

test('the browser scripts parse', () => {
  for (const file of ['boot.js', 'app.js', 'motion.js', 'charts.js']) {
    assert.doesNotThrow(() => new vm.Script(read('public', 'js', file), { filename: file }), file);
  }
});

test('the service worker caches the design system files', () => {
  const sw = read('public', 'js', 'sw.js');
  for (const file of ['/css/motion.css', '/css/charts.css', '/js/motion.js', '/js/charts.js', '/js/boot.js']) assert.ok(sw.includes(`'${file}'`), file);
});

test('charts are drawn from a table that stays in the page', async () => {
  const res = await request(ctx.app).get('/design/charts');
  const figures = res.text.match(/<figure class="ax-chart"[\s\S]*?<\/figure>/g) || [];
  assert.ok(figures.length >= 6, 'at least six charts');
  for (const f of figures) {
    assert.match(f, /<table>/);
    assert.match(f, /<figcaption>/);
    assert.match(f, /data-ax-chart="(line|area|bar|stacked|hbar|donut)"/);
  }
});
