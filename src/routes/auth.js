'use strict';
const express = require('express');
const { schemas, validate } = require('../validation');
const { signIn, signOut, requireAuth } = require('../middleware/auth');
const emails = require('../content/emails');

function authRoutes({ config, users, audit, limiters, loginThrottle, mail }) {
  const router = express.Router();
  const home = require('../content/app').homePath;

  router.get('/login', (req, res) => {
    if (req.user) return res.redirect(home);
    return res.render('auth/login', { title: 'Sign in', values: {}, errors: {}, notice: null });
  });

  router.post('/login', limiters.login, async (req, res) => {
    const { data, errors } = validate(schemas.login, req.body);
    if (errors) return res.status(422).render('auth/login', { title: 'Sign in', values: { email: req.body?.email }, errors, notice: null });
    const gate = await loginThrottle.attempt(data.email);
    if (!gate.allowed) {
      if (gate.justLocked) await audit.record({ action: 'auth.login_locked', details: { email: data.email }, req });
      const minutes = Math.ceil(gate.retryAfterSeconds / 60);
      res.set('Retry-After', String(gate.retryAfterSeconds));
      return res.status(429).render('auth/login', {
        title: 'Sign in', values: { email: data.email }, notice: null,
        errors: { _form: `Too many sign-in attempts for this email address. Wait ${minutes} minute${minutes === 1 ? '' : 's'} and try again, or ask your administrator to reset your password.` },
      });
    }
    const user = await users.authenticate(data.email, data.password);
    if (!user) {
      await audit.record({ action: 'auth.login_failed', details: { email: data.email }, req });
      // One message for every failure, so the page never reveals which emails have accounts.
      return res.status(401).render('auth/login', { title: 'Sign in', values: { email: data.email }, errors: { _form: 'Email or password is incorrect.' }, notice: null });
    }
    await loginThrottle.clear(data.email);
    const returnTo = await signIn(req, user);
    await audit.record({ actor: user, action: 'auth.login', targetType: 'user', targetId: user.id, req });
    if (user.must_change_password) return res.redirect(303, '/account/password');
    return res.redirect(303, returnTo || home);
  });

  router.post('/logout', async (req, res) => {
    if (req.user) await audit.record({ actor: req.user, action: 'auth.logout', targetType: 'user', targetId: req.user.id, req });
    await signOut(req);
    res.clearCookie('axiom.sid');
    return res.redirect(303, '/');
  });

  const renderPassword = (req, res, { errors = {}, done = false, status = 200 } = {}) =>
    res.status(status).render('account/password', { title: 'Change password', errors, done, forced: Boolean(req.user.must_change_password) });

  router.get('/account/password', requireAuth, (req, res) => renderPassword(req, res, { done: req.query.done === '1' }));

  router.post('/account/password', requireAuth, limiters.login, async (req, res) => {
    const { data, errors } = validate(schemas.changePassword, req.body);
    if (errors) return renderPassword(req, res, { errors, status: 422 });
    try {
      await users.changePassword(req.user.id, data.currentPassword, data.password, req.sessionID);
    } catch (err) {
      if (err.code === 'WRONG_PASSWORD') return renderPassword(req, res, { errors: { currentPassword: err.message }, status: 422 });
      throw err;
    }
    await audit.record({ actor: req.user, action: 'auth.password_changed', targetType: 'user', targetId: req.user.id, req });
    await mail.queue(emails.passwordChanged({ user: req.user, baseUrl: config.baseUrl }));
    return res.redirect(303, '/account/password?done=1');
  });

  return router;
}

module.exports = { authRoutes };
