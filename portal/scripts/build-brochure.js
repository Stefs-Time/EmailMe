#!/usr/bin/env node
'use strict';
/* global document -- used inside page.evaluate(), which runs in the browser */

/**
 * Builds the product overview PDF shown and downloadable in the app
 * (Guides → Product overview) from docs/brochure/mailharbor-overview.html.
 *
 *   cd portal && npm run brochure
 *
 * Needs Playwright with Chromium (a development tool; not used at runtime):
 *   npm i -D playwright && npx playwright install chromium
 * The generated PDF is committed, so production never runs this script.
 */
const path = require('node:path');
const fs = require('node:fs');

// `npm run brochure` builds the product overview (shown in the app). `npm run brochure -- pricing` and
// `npm run brochure -- reseller` build the internal sales PDFs next to their sources (never served by the app).
const MODE = process.argv[2] || 'overview';
const SALES = path.resolve(__dirname, '../../docs/internal/sales');
const TARGETS = {
  overview: { src: path.resolve(__dirname, '../../docs/brochure/mailharbor-overview.html'), out: path.resolve(__dirname, '../public/downloads/mailharbor-overview.pdf') },
  pricing: { src: path.join(SALES, 'mailharbor-pricing.html'), out: path.join(SALES, 'mailharbor-pricing.pdf') },
  reseller: { src: path.join(SALES, 'mailharbor-reseller.html'), out: path.join(SALES, 'mailharbor-reseller.pdf') },
};
if (!TARGETS[MODE]) {
  console.error(`Unknown brochure "${MODE}". Use one of: ${Object.keys(TARGETS).join(', ')}`);
  process.exit(1);
}
const PRICING = MODE === 'pricing';
const { src: SRC, out: OUT } = TARGETS[MODE];
const PREVIEWS = MODE === 'overview' ? path.resolve(__dirname, '../public/downloads/overview') : null;

(async () => {
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const browser = await chromium.launch();
  try {
    // The pricing source holds two editions: with the Pilot programme (.pilot-only) and the standard one
    // (.standard-only). Each PDF drops the other edition's elements before printing.
    const editions = PRICING
      ? [{ out: OUT, drop: '.standard-only' },
        { out: OUT.replace(/\.pdf$/, '-standard.pdf'), drop: '.pilot-only', show: '.standard-only' }]
      : [{ out: OUT }];
    for (const ed of editions) {
      const page = await browser.newPage();
      await page.goto(`file://${SRC}`, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(({ drop, show }) => {
        if (drop) document.querySelectorAll(drop).forEach((n) => n.remove());
        if (show) document.querySelectorAll(show).forEach((n) => n.classList.remove(show.slice(1)));
      }, { drop: ed.drop, show: ed.show });
      await page.pdf({ path: ed.out, format: 'A4', printBackground: true, preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
      await page.close();
      console.log(`Wrote ${path.relative(process.cwd(), ed.out)} (${Math.round(fs.statSync(ed.out).size / 1024)} KB)`);
    }

    // Page previews for the in-app viewer (images work on every device; inline PDFs don't).
    // Files are overwritten each run; pages.json tells the viewer how many pages exist.
    if (!PREVIEWS) return;
    fs.mkdirSync(PREVIEWS, { recursive: true });
    const shots = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 1.5 });
    await shots.goto(`file://${SRC}`, { waitUntil: 'networkidle' });
    await shots.evaluate(() => document.fonts.ready);
    const pages = await shots.$$('.page');
    for (const [i, el] of pages.entries()) {
      await el.screenshot({ path: path.join(PREVIEWS, `page-${i + 1}.jpg`), type: 'jpeg', quality: 82 });
    }
    fs.writeFileSync(path.join(PREVIEWS, 'pages.json'), JSON.stringify({ pages: pages.length, built: new Date().toISOString().slice(0, 10) }));
    console.log(`Wrote ${pages.length} page previews to ${path.relative(process.cwd(), PREVIEWS)}`);
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exit(1); });
