'use strict';
const express = require('express');
const brand = require('../content/brand');
const design = require('../content/design');
const appInfo = require('../content/app');
const pitch = require('../content/pitch');

function publicRoutes({ config }) {
  const router = express.Router();

  // Home: a signed-in person goes straight to work; everyone else sees what the app is and where to sign in.
  router.get('/', (req, res) => (req.user ? res.redirect(appInfo.homePath) : res.render('pages/home', { title: null, pitch })));
  // The Axiom brand guide, as in every Axiom app.
  router.get('/brand', (req, res) => res.render('pages/brand', { title: 'Brand', brand }));
  // The design system: live reference pages for components, charts and motion. Every app keeps these, so a
  // developer or designer can open /design in any Axiom app and see the same building blocks.
  router.get('/design', (req, res) => res.render('design/index', { title: 'Design system', design, brand }));
  router.get('/design/:slug', (req, res, next) => {
    const page = design.pages.find((p) => p.slug === req.params.slug);
    if (!page) return next();
    return res.render(`design/${page.slug}`, { title: page.title, page, design, brand, charts: Boolean(page.charts) });
  });

  router.get('/privacy', (req, res) => res.render('pages/privacy', { title: 'Privacy notice' }));

  router.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));

  if (config.pwaEnabled) {
    const app = appInfo;
    router.get('/manifest.webmanifest', (req, res) => {
      res.type('application/manifest+json').json({
        name: app.name,
        short_name: app.shortName,
        start_url: appInfo.homePath,
        display: 'standalone',
        background_color: '#0A0F14',
        theme_color: '#0A0F14',
        icons: [
          { src: '/img/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/img/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
    });
    router.get('/sw.js', (req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(require('node:path').join(__dirname, '..', '..', 'public', 'js', 'sw.js'));
    });
  }

  return router;
}

module.exports = { publicRoutes };
