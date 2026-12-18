'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers');

let ctx;
before(async () => {
  ctx = await setup();
  await ctx.services.audit.record({ action: 'test.event', details: { n: 1 } });
});
after(() => ctx.pool.end());

test('audit records can be added but never changed or removed', async () => {
  await assert.rejects(ctx.pool.query("UPDATE audit_log SET action = 'test.changed'"), /append-only/);
  await assert.rejects(ctx.pool.query('DELETE FROM audit_log'), /append-only/);
  await assert.rejects(ctx.pool.query('TRUNCATE audit_log'), /append-only/);
  const { rows } = await ctx.pool.query('SELECT action FROM audit_log');
  assert.deepEqual(rows.map((r) => r.action), ['test.event']);
});

test('action names are checked by the database', async () => {
  await assert.rejects(ctx.pool.query("INSERT INTO audit_log (action) VALUES ('Bad Action!')"), /check constraint/);
});

test('oversized details are replaced rather than stored', async () => {
  await ctx.services.audit.record({ action: 'test.big', details: { blob: 'x'.repeat(10_000) } });
  const { rows } = await ctx.pool.query("SELECT details FROM audit_log WHERE action = 'test.big'");
  assert.deepEqual(rows[0].details, { truncated: true });
});

test('pages of the log use keyset pagination', async () => {
  for (let i = 0; i < 5; i += 1) await ctx.services.audit.record({ action: 'test.page' });
  const first = await ctx.services.audit.list({ limit: 2 });
  assert.equal(first.items.length, 2);
  const second = await ctx.services.audit.list({ limit: 2, beforeId: first.nextBeforeId });
  assert.ok(second.items.every((r) => Number(r.id) < Number(first.items[1].id)));
});
