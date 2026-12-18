'use strict';
// The copies in licensing/axiom-website/ must be exactly what was taken from the Axiom website (the source of
// truth), and the reference client the app runs on must reach the expected result for every test vector (spec §10).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { FILES, TARGET, MANIFEST, sha256 } = require('../scripts/sync-licensing');
const { verifyToken, SPEC_VERSION } = require('../licensing/axiom-website/clients/node/axiom-licence');

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const vectors = JSON.parse(fs.readFileSync(path.join(TARGET, 'docs/licensing/test-vectors.json'), 'utf8'));

test('the licensing files are unchanged copies of the ones in the manifest', () => {
  assert.match(manifest.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(Object.keys(manifest.files).sort(), [...FILES].sort());
  for (const rel of FILES) {
    assert.equal(sha256(path.join(TARGET, rel)), manifest.files[rel], `${rel} was edited here: change it in the Axiom website repository and run npm run sync-licensing`);
  }
});

test('the reference client and the vectors are for spec version 1', () => {
  assert.equal(SPEC_VERSION, 1);
  assert.equal(vectors.spec, 'axiom-licensing/1');
  assert.equal(manifest.spec, vectors.spec);
  assert.ok(vectors.vectors.length >= 23);
});

for (const v of vectors.vectors) {
  test(`test vector: ${v.name}`, () => {
    const c = vectors.context;
    const result = verifyToken(v.token, { publicKeys: c.pinnedKeys, issuer: c.issuer, appCode: c.appCode, instanceId: c.instanceId, licenceKey: c.licenceKey, now: c.now, ...v.options });
    assert.equal(result.ok, v.expect.ok, result.error);
    if (v.expect.ok) {
      assert.equal(result.claims.run, v.expect.run);
      assert.equal(result.claims.st, v.expect.status);
    } else {
      assert.equal(result.error, v.expect.error);
    }
  });
}
