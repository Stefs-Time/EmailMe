'use strict';
// Lockfile policy check (CI): every package comes from the public npm registry over https, with an integrity hash.
// Catches lockfiles that point at git URLs, tarballs on other hosts or http, which `npm ci` would otherwise accept.
const fs = require('node:fs');
const path = require('node:path');

function checkLockfile(lock) {
  const problems = [];
  if (lock.lockfileVersion < 2) problems.push(`lockfileVersion ${lock.lockfileVersion} is too old; use npm 7 or later`);
  for (const [name, pkg] of Object.entries(lock.packages || {})) {
    if (!name || pkg.link) continue; // the root project and workspace links
    if (!pkg.resolved) { problems.push(`${name}: no "resolved" URL`); continue; }
    if (!pkg.resolved.startsWith('https://registry.npmjs.org/')) problems.push(`${name}: resolved from ${pkg.resolved}`);
    if (!/^sha512-/.test(pkg.integrity || '')) problems.push(`${name}: missing sha512 integrity`);
  }
  return problems;
}

if (require.main === module) {
  const file = path.join(__dirname, '..', 'package-lock.json');
  const problems = checkLockfile(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (problems.length) {
    console.error(`package-lock.json failed the policy check:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log('package-lock.json: all packages from registry.npmjs.org over https with sha512 integrity');
}

module.exports = { checkLockfile };
