'use strict';
// Per-account sign-in limit, alongside the per-address limit in app.js. The per-address limit alone lets an attacker
// who spreads guesses over many addresses try one account without end; this one caps guesses per email address.
//
// Every attempt is counted *before* the password is checked, in one atomic statement, so a burst of parallel requests
// can't all slip in before the count catches up. More than maxAttempts attempts within lockMinutes locks the email for
// lockMinutes; while locked, attempts are refused without checking the password (so a correct guess can't be learnt).
// Unknown emails are counted the same way, so the limit says nothing about which emails have accounts.
// It is a temporary slow-down, never a permanent lock, so nobody can lock a colleague out for longer than lockMinutes.

const PRUNE_EVERY_MS = 60 * 60 * 1000;

function createLoginThrottle(pool, { maxAttempts, lockMinutes }, { now = () => Date.now() } = {}) {
  let lastPrune = 0;

  /**
   * Counts one attempt for email. Returns { allowed, retryAfterSeconds, justLocked }:
   * justLocked is true only for the attempt that started the lock, so the caller can record it once.
   */
  async function attempt(email) {
    const { rows } = await pool.query(
      `INSERT INTO login_throttle AS t (email, attempts, window_started_at, locked_until, updated_at)
       VALUES ($1, 1, now(), CASE WHEN 1 > $2 THEN now() + make_interval(mins => $3) END, now())
       ON CONFLICT (email) DO UPDATE SET
         attempts = CASE WHEN t.locked_until > now() THEN t.attempts + 1
                         WHEN t.window_started_at <= now() - make_interval(mins => $3) THEN 1
                         ELSE t.attempts + 1 END,
         window_started_at = CASE WHEN t.locked_until > now() THEN t.window_started_at
                                  WHEN t.window_started_at <= now() - make_interval(mins => $3) THEN now()
                                  ELSE t.window_started_at END,
         locked_until = CASE WHEN t.locked_until > now() THEN t.locked_until
                             WHEN t.window_started_at > now() - make_interval(mins => $3) AND t.attempts + 1 > $2
                               THEN now() + make_interval(mins => $3)
                             ELSE NULL END,
         updated_at = now()
       RETURNING attempts, locked_until, GREATEST(0, CEIL(EXTRACT(EPOCH FROM (locked_until - now()))))::int AS retry_after`,
      [email, maxAttempts, lockMinutes]
    );
    const row = rows[0];
    prune();
    if (!row.locked_until) return { allowed: true, retryAfterSeconds: 0, justLocked: false };
    return { allowed: false, retryAfterSeconds: Math.max(1, row.retry_after), justLocked: row.attempts === maxAttempts + 1 };
  }

  /** After a successful sign-in or an admin password reset: the email starts afresh. */
  async function clear(email, client = pool) {
    await client.query('DELETE FROM login_throttle WHERE email = $1', [email]);
  }

  /** Removes rows untouched for a day, at most once an hour per process. Never fails the sign-in. */
  function prune() {
    if (now() - lastPrune < PRUNE_EVERY_MS) return;
    lastPrune = now();
    pool.query("DELETE FROM login_throttle WHERE updated_at < now() - interval '1 day'").catch(() => {});
  }

  return { attempt, clear };
}

module.exports = { createLoginThrottle };
