'use strict';
// The brand files are copies of the Axiom website's (Stefs-Time/axiom-website, public/img/). These checksums were taken
// from the website's files, so a test fails if a framework copy is edited, replaced or lost. When the website's artwork
// changes, copy the new files here and update the checksums in the same pull request (docs/NEW_APP.md says how).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const brand = require('../src/content/brand');
const { setup } = require('./helpers');

const IMG = path.join(__dirname, '..', 'public', 'img');
const WEBSITE_SHA256 = Object.freeze({
  'apple-touch-icon.png': '2ce7f189123a1a60c3ea18f09bca90c5ce3aaabdb6046aef0140f958efdd78af',
  'circuit-pulse.svg': 'def79e0ecb42bd94841ae6875f4753148e2840b332b9fa672177ab4277be6509',
  'circuit-traces.svg': '68990f769c29e2aa4a6b7f45e609d87489d542f784fef9518c5dc55596d158dd',
  'circuit.svg': '05def33dc35d9e19a3d741e3e9b2b07a2ed0e0167dfa51da194e105bdef23618',
  'email/axiom-emblem-v1.jpg': 'fe75fa1ea48cbc2fca9d9480f6a98720dc3476f49a31e5300adc4aeac56463d1',
  'emblem-116.webp': '3d2a52ebfbda07b6be4c3335cb9e0fbdb629820a43df4bcd1bfba0ce8812bc80',
  'emblem-alpha.webp': '8d4b1ae7b16e8a50bc3332f1b5a625131bd7e8d0d41cd8de361c3cfce4f00d0c',
  'emblem.webp': '8f29af82c748e8cc08e150e69c30b2d194c3ed95341afdf2c4356484e6be01c1',
  'favicon-32.png': '35ddbd8d4231e9ba4f91b7cf64df2142a4bfcb8f0aa00051f936ed6c05bd7680',
  'icon-192.png': '09164890cb69c08f366d1d1ee619503c349ea1618086244ff56726ea3e7d86cf',
  'icon-512.png': 'd6cd26aa950e678867c266106f7f20fb43c2f21a2d66c3b9793dd46fb9902256',
  'logo-full-alpha.webp': 'a9440c48bddbb302a95d8dbf389ebc9c9bffc2cd46f2a15fbe1d85228186a31b',
  'logo-full.webp': 'a29832b506845a1591ad618ac06c1c3a64a36c4afd0110db289060f89d50a340',
  'og-default.jpg': 'e66c678acc3dc838c6f0fea35188e312d3b6a50dd3a4f5287bbfc10249259cc1',
  'wordmark.webp': '3a2b375125e67db3c9d9d4bf9c42f9d14187f408f434b550e508e644b7d7f195',
});

let ctx;
before(async () => { ctx = await setup({ env: { BASE_URL: 'https://gate.example.test' } }); });
after(() => ctx.pool.end());

test('every brand file is byte for byte the Axiom website\'s copy, and none is missing or extra', () => {
  const present = fs.readdirSync(IMG, { recursive: true }).filter((f) => fs.statSync(path.join(IMG, f)).isFile()).sort();
  assert.deepEqual(present, Object.keys(WEBSITE_SHA256).sort());
  for (const [file, sha] of Object.entries(WEBSITE_SHA256)) {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(IMG, file))).digest('hex');
    assert.equal(actual, sha, file);
  }
});

test('every logo file the brand page lists is served with the right type', async () => {
  const types = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
  for (const f of brand.logo.files) {
    const res = await request(ctx.app).get(f.path);
    assert.equal(res.status, 200, f.path);
    assert.match(res.headers['content-type'], new RegExp(`^${types[path.extname(f.path)]}`), f.path);
  }
});

test('the animated circuit is plain SVG: no script and nothing loaded from elsewhere', () => {
  const svg = fs.readFileSync(path.join(IMG, 'circuit-pulse.svg'), 'utf8');
  assert.match(svg, /<animate/);
  assert.doesNotMatch(svg, /<script|<foreignObject|\bon[a-z]+=|href=/i);
});

test('wide screens get the animated circuit; phones and reduced motion keep the still one', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
  const media = /@media \(min-width: 768px\) and \(prefers-reduced-motion: no-preference\) \{([^@]*?)\n\}/.exec(css);
  assert.ok(media, 'the media query exists');
  assert.match(media[1], /circuit-pulse\.svg/);
  assert.equal(css.split('circuit-pulse.svg').length - 1, 1, 'the animated file appears only inside that media query');
  assert.match(css, /\.ax-hero \{[^}]*circuit-traces\.svg/);
});

test('a shared link shows the Axiom preview picture, with absolute addresses from BASE_URL', async () => {
  const res = await request(ctx.app).get('/privacy');
  const meta = (prop) => new RegExp(`<meta property="${prop}" content="([^"]*)">`).exec(res.text)?.[1];
  assert.equal(meta('og:image'), 'https://gate.example.test/img/og-default.jpg');
  assert.equal(meta('og:url'), 'https://gate.example.test/privacy');
  assert.match(meta('og:title'), /^Privacy notice · /);
  assert.equal(meta('og:image:width'), '1200');
  assert.equal(meta('og:image:height'), '630');
  assert.match(res.text, /<meta name="robots" content="noindex, nofollow">/, 'previews never make the app indexable');
});

test('the voice rules carry the website\'s current content rules', async () => {
  const rules = brand.voice.map((v) => `${v.rule} ${v.example}`).join('\n');
  assert.match(rules, /starting prices/);
  assert.match(rules, /not VAT-registered/);
  assert.match(rules, /August 2027/);
  for (const word of ['food manufacturing plants', 'cold store management', 'yield management']) assert.ok(rules.includes(word), word);
  const page = await request(ctx.app).get('/brand');
  assert.match(page.text, /August 2027/, 'the brand page shows them');
});
