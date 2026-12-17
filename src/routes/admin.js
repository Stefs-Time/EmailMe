'use strict';
const express = require('express');
const { ROLES } = require('../config');
const { withTransaction } = require('../db');
const { schemas, validate } = require('../validation');
const { requireRole, atLeast, ROLE_LABELS } = require('../middleware/auth');
const { describeSmtp } = require('../config');
const emails = require('../content/emails');
const pitch = require('../content/pitch');

function adminRoutes({ config, pool, users, audit, licence, loginThrottle, mail }) {
  const router = express.Router();
  router.use('/admin', requireRole('admin'));

  // Only Axiom support can give or change the support role; customer admins manage everyone else.
  const assignableBy = (user) => (atLeast(user, 'support') ? ROLES : ROLES.filter((r) => r !== 'support'));

  router.get('/admin', async (req, res) => {
    const list = await users.list();
    res.render('admin/index', { title: 'Admin', userCount: list.filter((u) => u.is_active).length });
  });

  async function renderUsers(req, res, { errors = {}, values = {}, status = 200 } = {}) {
    res.status(status).render('admin/users', {
      title: 'Users', users: await users.list(), roles: ROLES, assignable: assignableBy(req.user), errors, values,
      flash: req.query.done ? { added: 'Person added.', saved: 'Change saved.', reset: 'Password reset. They\'ll choose a new one when they sign in.' }[req.query.done] || null : null,
    });
  }

  router.get('/admin/users', (req, res) => renderUsers(req, res));

  router.post('/admin/users', async (req, res) => {
    const { data, errors } = validate(schemas.createUser, req.body);
    const values = { fullName: req.body?.fullName, email: req.body?.email, role: req.body?.role };
    if (errors) return renderUsers(req, res, { errors, values, status: 422 });
    if (!assignableBy(req.user).includes(data.role)) return renderUsers(req, res, { errors: { role: 'You can\'t give that role.' }, values, status: 403 });
    try {
      await withTransaction(pool, async (client) => {
        const created = await users.create({ ...data, mustChangePassword: true }, client);
        await audit.record({ actor: req.user, action: 'user.created', targetType: 'user', targetId: created.id, details: { email: created.email, role: created.role }, req }, client);
        await mail.queue(emails.welcome({ user: created, actor: req.user, roleLabel: ROLE_LABELS[created.role], baseUrl: config.baseUrl }), client);
      });
    } catch (err) {
      if (err.code === 'EMAIL_TAKEN') return renderUsers(req, res, { errors: { email: err.message }, values, status: 409 });
      throw err;
    }
    return res.redirect(303, '/admin/users?done=added');
  });

  async function loadTarget(req) {
    const { data: id, errors } = validate(schemas.id, req.params.id);
    if (errors) return null;
    return users.findById(id);
  }

  /** People can't change their own role or deactivate themselves, and only support can touch a support account. */
  function canManage(actor, target) {
    return target && target.id !== actor.id && (target.role !== 'support' || atLeast(actor, 'support'));
  }

  router.post('/admin/users/:id', async (req, res) => {
    const target = await loadTarget(req);
    if (!target) return res.status(404).render('errors/error', { title: 'Not found', status: 404, heading: 'User not found', message: 'That person doesn\'t exist.' });
    if (!canManage(req.user, target)) return renderUsers(req, res, { errors: { _form: 'You can\'t change that account.' }, status: 403 });
    const { data, errors } = validate(schemas.updateUser, req.body);
    if (errors) return renderUsers(req, res, { errors: { _form: Object.values(errors)[0] }, status: 422 });
    if (data.role && !assignableBy(req.user).includes(data.role)) return renderUsers(req, res, { errors: { _form: 'You can\'t give that role.' }, status: 403 });
    try {
      await withTransaction(pool, async (client) => {
        const { before, after } = await users.update(target.id, data, client);
        const changes = {};
        if (before.role !== after.role) changes.role = { from: before.role, to: after.role };
        if (before.is_active !== after.is_active) changes.active = { from: before.is_active, to: after.is_active };
        if (Object.keys(changes).length) {
          await audit.record({ actor: req.user, action: 'user.updated', targetType: 'user', targetId: target.id, details: changes, req }, client);
        }
      });
    } catch (err) {
      if (err.code === 'LAST_ADMIN') return renderUsers(req, res, { errors: { _form: err.message }, status: 409 });
      throw err;
    }
    return res.redirect(303, '/admin/users?done=saved');
  });

  router.get('/admin/users/:id/reset', async (req, res) => {
    const target = await loadTarget(req);
    if (!canManage(req.user, target)) return res.redirect(303, '/admin/users');
    return res.render('admin/reset', { title: 'Reset password', target, errors: {} });
  });

  router.post('/admin/users/:id/reset', async (req, res) => {
    const target = await loadTarget(req);
    if (!canManage(req.user, target)) return res.redirect(303, '/admin/users');
    const { data, errors } = validate(schemas.resetPassword, req.body);
    if (errors) return res.status(422).render('admin/reset', { title: 'Reset password', target, errors });
    await withTransaction(pool, async (client) => {
      await users.resetPassword(target.id, data.password, client);
      await loginThrottle.clear(target.email, client); // a reset also lifts a sign-in lock
      await audit.record({ actor: req.user, action: 'user.password_reset', targetType: 'user', targetId: target.id, req }, client);
      await mail.queue(emails.passwordReset({ user: target, actor: req.user, baseUrl: config.baseUrl }), client);
    });
    return res.redirect(303, '/admin/users?done=reset');
  });

  router.get('/admin/audit', async (req, res) => {
    const before = /^\d{1,18}$/.test(String(req.query.before || '')) ? req.query.before : null;
    const page = await audit.list({ beforeId: before });
    res.render('admin/audit', { title: 'Audit log', ...page });
  });

  // Export always works, even while the licence is blocked: a customer can always take their records with them
  // (the route is on the gate's list in src/middleware/licence.js).
  router.get('/admin/audit.csv', async (req, res) => {
    await audit.record({ actor: req.user, action: 'audit.exported', req });
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.set('Cache-Control', 'no-store');
    for await (const chunk of audit.exportCsv()) {
      if (!res.write(chunk)) await new Promise((resolve) => res.once('drain', resolve));
    }
    res.end();
  });

  router.get('/admin/licence', (req, res) => res.render('admin/licence', { title: 'Licence' }));

  router.post('/admin/licence/check', async (req, res) => {
    const state = await licence.check();
    await audit.record({ actor: req.user, action: 'licence.checked', details: { mode: state.mode, status: state.status }, req });
    res.redirect(303, '/admin/licence');
  });

  async function renderEmail(req, res, { check = null, status = 200 } = {}) {
    res.status(status).render('admin/email', {
      title: 'Email', enabled: mail.enabled, smtp: describeSmtp(config.smtp), from: config.smtp?.from || null,
      ...(mail.enabled ? await mail.overview() : { counts: null, recent: [] }), check,
      flash: req.query.done === 'test' ? `Test email queued for ${req.user.email}. It should arrive within a minute.` : null,
    });
  }

  router.get('/admin/email', (req, res) => renderEmail(req, res));

  router.post('/admin/email/test', async (req, res) => {
    if (!mail.enabled) return renderEmail(req, res, { status: 409 });
    const id = await mail.queue(emails.test({ user: req.user, baseUrl: config.baseUrl }));
    await audit.record({ actor: req.user, action: 'email.test_queued', targetType: 'email', targetId: id, req });
    return res.redirect(303, '/admin/email?done=test');
  });

  router.post('/admin/email/check', async (req, res) => renderEmail(req, res, { check: await mail.verify() }));

  router.get('/admin/pitch', (req, res) => res.render('admin/pitch', { title: 'About this app', pitch }));

  return router;
}

module.exports = { adminRoutes };
