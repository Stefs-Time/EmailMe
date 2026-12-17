'use strict';
const express = require('express');
const brand = require('../content/brand');

function publicRoutes({ config }) {
  const router = express.Router();

  router.get('/', (req, res) => res.render('pages/brand', { title: 'Brand', brand }));
  router.get('/privacy', (req, res) => res.render('pages/privacy', { title: 'Privacy notice' }));

  router.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));

  if (config.pwaEnabled) {
    const app = require('../content/app');
    router.get('/manifest.webmanifest', (req, res) => {
      res.type('application/manifest+json').json({
        name: app.name,
        short_name: app.shortName,
        start_url: '/',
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
