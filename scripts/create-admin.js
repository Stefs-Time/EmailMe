'use strict';
// Creates the first administrator (or an Axiom support account) from the command line:
//   ADMIN_PASSWORD='a long passphrase' npm run create-admin -- --email you@company.co.za --name "Your Name" [--role support]
// The password comes from the environment, never from the command line, so it doesn't land in shell history.
// On Railway: run it once with `railway run`, then remove ADMIN_PASSWORD.
const { parseArgs } = require('node:util');
const { loadConfig } = require('../src/config');
const { createPool, withTransaction } = require('../src/db');
const { createUserService } = require('../src/services/users');
const { createAuditService } = require('../src/services/audit');
const { schemas, validate } = require('../src/validation');

async function main() {
  const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', default: 'admin' } } });
  if (!['admin', 'support'].includes(values.role)) throw new Error('--role must be admin or support');
  const { data, errors } = validate(schemas.createUser, { email: values.email, fullName: values.name, role: values.role, password: process.env.ADMIN_PASSWORD });
  if (errors) throw new Error(`Please fix: ${Object.entries(errors).map(([k, v]) => `${k}: ${v}`).join('; ')}`);
  const config = loadConfig();
  const pool = createPool(config);
  try {
    const user = await withTransaction(pool, async (client) => {
      const created = await createUserService(pool).create(data, client);
      await createAuditService(pool, console).record({ action: 'user.created', targetType: 'user', targetId: created.id, details: { email: created.email, role: created.role, via: 'create-admin' } }, client);
      return created;
    });
    console.log(`Created ${user.role} ${user.email} (id ${user.id}).`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
