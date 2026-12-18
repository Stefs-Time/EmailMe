'use strict';
const argon2 = require('argon2');
const { ROLES } = require('../config');

// Argon2id at or above the OWASP Password Storage Cheat Sheet minimum (m=19 MiB, t=2, p=1), sized for a small container.
const HASH_OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 3, parallelism: 1 };
const hashPassword = (password) => argon2.hash(password, HASH_OPTIONS);

// A fixed dummy hash, so signing in with an unknown email takes about as long as with a known one.
let dummyHashPromise = null;
const dummyHash = () => (dummyHashPromise ??= argon2.hash('not-a-real-password', HASH_OPTIONS));

const COLUMNS = 'id, email, full_name, role, is_active, must_change_password, last_login_at, created_at, updated_at';

class UserError extends Error {
  constructor(code, message, status = 422) {
    super(message);
    this.code = code;
    this.status = status;
    this.publicMessage = message;
  }
}

function createUserService(pool) {
  async function create({ email, fullName, password, role, mustChangePassword = false }, client = pool) {
    if (!ROLES.includes(role)) throw new UserError('BAD_ROLE', 'Choose a valid role.');
    const hash = await hashPassword(password);
    try {
      const { rows } = await client.query(
        `INSERT INTO users (email, full_name, password_hash, role, must_change_password)
         VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
        [email, fullName, hash, role, mustChangePassword]
      );
      return rows[0];
    } catch (err) {
      if (err.code === '23505') throw new UserError('EMAIL_TAKEN', 'A user with that email already exists.', 409);
      throw err;
    }
  }

  /** Returns the user on a correct password for an active account, otherwise null. Always does one hash check. */
  async function authenticate(email, password) {
    const { rows } = await pool.query(`SELECT ${COLUMNS}, password_hash FROM users WHERE email = $1`, [email]);
    const user = rows[0];
    if (!user) {
      await argon2.verify(await dummyHash(), password).catch(() => false);
      return null;
    }
    const ok = await argon2.verify(user.password_hash, password).catch(() => false);
    if (!ok || !user.is_active) return null;
    if (argon2.needsRehash(user.password_hash, HASH_OPTIONS)) {
      await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(password)]);
    }
    await pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    delete user.password_hash;
    return user;
  }

  async function findById(id) {
    const { rows } = await pool.query(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
    return rows[0] || null;
  }

  async function list() {
    const { rows } = await pool.query(`SELECT ${COLUMNS} FROM users ORDER BY is_active DESC, lower(full_name), id LIMIT 500`);
    return rows;
  }

  async function countActiveAdmins(client = pool) {
    const { rows } = await client.query("SELECT count(*)::int AS n FROM users WHERE is_active AND role IN ('admin', 'support')");
    return rows[0].n;
  }

  /** Changes role or active flag. Refuses to remove the last active administrator, so nobody is locked out. */
  async function update(id, { role, isActive }, client) {
    const { rows } = await client.query(`SELECT ${COLUMNS} FROM users WHERE id = $1 FOR UPDATE`, [id]);
    const before = rows[0];
    if (!before) throw new UserError('NOT_FOUND', 'User not found.', 404);
    const nextRole = role ?? before.role;
    const nextActive = isActive ?? before.is_active;
    if (!ROLES.includes(nextRole)) throw new UserError('BAD_ROLE', 'Choose a valid role.');
    const wasAdmin = before.is_active && ['admin', 'support'].includes(before.role);
    const staysAdmin = nextActive && ['admin', 'support'].includes(nextRole);
    if (wasAdmin && !staysAdmin) {
      // Lock every admin row so two simultaneous changes can't both remove "the other" last admin.
      await client.query("SELECT id FROM users WHERE is_active AND role IN ('admin', 'support') FOR UPDATE");
      if ((await countActiveAdmins(client)) <= 1) throw new UserError('LAST_ADMIN', 'You can\'t remove the last active administrator.', 409);
    }
    const { rows: updated } = await client.query(
      `UPDATE users SET role = $2, is_active = $3, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, nextRole, nextActive]
    );
    if (!nextActive) await signOutEverywhere(id, client);
    return { before, after: updated[0] };
  }

  async function changePassword(id, currentPassword, newPassword, keepSessionId) {
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1 AND is_active', [id]);
    if (!rows[0]) throw new UserError('NOT_FOUND', 'User not found.', 404);
    const ok = await argon2.verify(rows[0].password_hash, currentPassword).catch(() => false);
    if (!ok) throw new UserError('WRONG_PASSWORD', 'Your current password is not correct.');
    await pool.query('UPDATE users SET password_hash = $2, must_change_password = false, updated_at = now() WHERE id = $1', [id, await hashPassword(newPassword)]);
    await signOutEverywhere(id, pool, keepSessionId);
  }

  /** Admin reset: sets a temporary password the user must change at next sign-in, and ends their sessions. */
  async function resetPassword(id, temporaryPassword, client) {
    const { rowCount } = await client.query(
      'UPDATE users SET password_hash = $2, must_change_password = true, updated_at = now() WHERE id = $1',
      [id, await hashPassword(temporaryPassword)]
    );
    if (!rowCount) throw new UserError('NOT_FOUND', 'User not found.', 404);
    await signOutEverywhere(id, client);
  }

  /** Ends the user's sessions (all of them, or all but keepSessionId). */
  async function signOutEverywhere(id, client = pool, keepSessionId = null) {
    await client.query(
      "DELETE FROM session WHERE (sess->>'userId')::bigint = $1 AND ($2::text IS NULL OR sid <> $2)",
      [id, keepSessionId]
    );
  }

  return { create, authenticate, findById, list, update, changePassword, resetPassword, countActiveAdmins };
}

module.exports = { createUserService, hashPassword, UserError };
