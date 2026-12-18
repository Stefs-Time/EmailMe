'use strict';
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const { rateLimit } = require('express-rate-limit');
const compression = require('compression');

const appInfo = require('./content/app');
const design = require('./content/design');
const menu = require('./content/nav');
const { createLogger } = require('./logger');
const { createUserService } = require('./services/users');
const { createAuditService } = require('./services/audit');
const { createLicenceService } = require('./services/licence');
const { createLoginThrottle } = require('./services/loginThrottle');
const { createMailService } = require('./services/mail');
const { requestContext } = require('./middleware/requestContext');
const { csrfProtection } = require('./middleware/csrf');
const { loadUser, requirePasswordChange, atLeast, ROLE_LABELS } = require('./middleware/auth');
const { licenceGate } = require('./middleware/licence');
const { notFound, errorHandler } = require('./middleware/errors');
const { systemRoutes } = require('./routes/system');
const { publicRoutes } = require('./routes/public');
const { authRoutes } = require('./routes/auth');
const { adminRoutes } = require('./routes/admin');
const { licenceRoutes } = require('./routes/licence');
const { apiRoutes } = require('./routes/api');
const { createMailRuntime } = require('./services/mail/runtime');
const { recipientRoutes, mailRoutes, API } = require('./routes/mail');

const dateFmt = new Intl.DateTimeFormat('en-ZA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Johannesburg' });
const randFmt = new Intl.NumberFormat('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true });

/** R 1 499.50: a space between thousands and a full stop for cents, as the brand guide asks. */
const fmtRand = (value) => `R ${randFmt.format(Number(value || 0)).replace(/[\s\u00a0\u202f,]/g, ' ').replace(/ (\d{2})$/, '.$1')}`;

function createApp({ config, pool, logger = createLogger({ quiet: config.isTest }), fetchImpl = globalThis.fetch, mailTransport = null, now = () => Date.now() }) {
  const app = express();
  const users = createUserService(pool);
  const audit = createAuditService(pool, logger);
  const licence = createLicenceService({ pool, config, logger, audit, fetchImpl, now });
  const loginThrottle = createLoginThrottle(pool, { maxAttempts: config.loginMaxAttempts, lockMinutes: config.loginLockMinutes });
  const mail = createMailService({ pool, config, logger, audit, transport: mailTransport });
  // The email product itself: its settings, the campaign mail server and the background loops.
  const mailRuntime = createMailRuntime({ pool, config, logger, licence });
  const deps = { config, pool, logger, users, audit, licence, loginThrottle, mail, mailRuntime };

  app.disable('x-powered-by');
  // Railway ends TLS at its edge proxy; trust exactly one hop so req.ip and secure cookies are right.
  app.set('trust proxy', 1);
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  if (config.isProd) app.enable('view cache');

  app.use(requestContext({ logger, quiet: config.isTest }));
  app.use(compression());
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        // https: lets the campaign editor and the Inbox show pictures hosted elsewhere.
        'img-src': ["'self'", 'data:', 'https:'],
        'font-src': ["'self'"],
        'connect-src': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
        'worker-src': ["'self'"],
        'manifest-src': ["'self'"],
        'upgrade-insecure-requests': config.isProd ? [] : null,
      },
    },
    strictTransportSecurity: config.isProd ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  // Customer apps are private tools: keep every page out of search engines.
  app.use((req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow'); next(); });

  // View defaults first, so even an early error can render a page.
  app.use((req, res, next) => {
    Object.assign(res.locals, {
      app: appInfo,
      designPages: design.pages,
      mainMenu: menu.forRole,
      path: req.path,
      requestId: req.id,
      currentUser: null,
      licence: licence.state(),
      pwaEnabled: config.pwaEnabled,
      baseUrl: config.baseUrl,
      roleLabels: ROLE_LABELS,
      atLeast,
      csrfToken: () => '',
      year: new Date().getFullYear(),
      fmtDate: (d) => dateFmt.format(new Date(d)),
      fmtRand,
    });
    next();
  });

  app.use(systemRoutes(deps));

  const staticOpts = { maxAge: config.isProd ? '1d' : 0, index: false };
  // The working screens are ES modules with no version in their address, so the browser checks them on every load
  // (a cheap 304). A cache lifetime would mix old and new modules for a while after each deploy.
  const revalidate = { ...staticOpts, maxAge: 0, setHeaders: (res) => res.set('Cache-Control', 'no-cache') };
  app.use('/js/mail', express.static(path.join(__dirname, '..', 'public', 'js', 'mail'), revalidate));
  app.use('/downloads', express.static(path.join(__dirname, '..', 'public', 'downloads'), revalidate));
  app.use(express.static(path.join(__dirname, '..', 'public'), staticOpts));
  const vendor = (p) => path.join(__dirname, '..', 'node_modules', p);
  const vendorOpts = { ...staticOpts, maxAge: config.isProd ? '30d' : 0 };
  app.use('/vendor/bootstrap', express.static(vendor('bootstrap/dist'), vendorOpts));
  app.use('/vendor/bootstrap-icons', express.static(vendor('bootstrap-icons/font'), vendorOpts));
  app.use('/vendor/montserrat', express.static(vendor('@fontsource/montserrat/files'), vendorOpts));

  // What the people who receive the emails use: unsubscribe, view in browser, tracking, opt-in, sign-up forms, hosted
  // images, and the bounce webhook. No session and no CSRF token (each link carries its own unguessable token), and
  // before the licence gate: a lapsed licence must never stop someone unsubscribing or break a link in an email
  // that has already been sent.
  app.use(recipientRoutes(deps));

  // Campaign documents are larger than the framework's 64 KB limit for forms.
  app.use(API, express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb', parameterLimit: 50 }));
  app.use(express.json({ limit: '64kb' }));

  app.use(session({
    store: new PgSession({
      pool,
      tableName: 'session',
      createTableIfMissing: false,
      pruneSessionInterval: config.isTest ? false : 60 * 15,
      errorLog: (...args) => logger.error('session store error', { detail: args.map(String).join(' ') }),
    }),
    name: 'axiom.sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: config.sessionHours * 60 * 60 * 1000 },
  }));

  app.use(csrfProtection);
  app.use(loadUser(users));
  app.use(requirePasswordChange);
  app.use(licenceGate(licence));

  const limiter = (windowMinutes, limit) => rateLimit({
    windowMs: windowMinutes * 60_000,
    limit: config.isTest ? 1000 : limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res, next) => {
      const err = new Error('Too many requests');
      err.status = 429;
      next(err);
    },
  });
  deps.limiters = { login: limiter(15, 10), licenceRetry: limiter(15, 20) };

  app.use(licenceRoutes(deps));
  app.use(publicRoutes(deps));
  app.use(authRoutes(deps));
  app.use(adminRoutes(deps));
  app.use(apiRoutes(deps));
  app.use(mailRoutes(deps));

  app.use(notFound);
  app.use(errorHandler(logger));

  app.locals.services = { users, audit, licence, mail, mailRuntime }; // for server.js and tests
  return app;
}

module.exports = { createApp, fmtRand };
