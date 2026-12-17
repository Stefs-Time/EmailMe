'use strict';
// Copies the Licence Validation Spec, its contract, test vectors and reference clients from a checkout of the Axiom
// website (Stefs-Time/axiom-website) into licensing/axiom-website/, and records where they came from and their
// checksums in licensing/MANIFEST.json. The website repository is the source of truth: never edit the copies here.
//
//   npm run sync-licensing -- ../axiom-website
//
// test/licensing-vendor.test.js fails when a copy no longer matches the manifest or a test vector stops passing.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const TARGET = path.join(ROOT, 'licensing', 'axiom-website');
const MANIFEST = path.join(ROOT, 'licensing', 'MANIFEST.json');
const SOURCE_REPOSITORY = 'Stefs-Time/axiom-website';

// The same relative paths as in the website repository, so the links inside the documents keep working.
const FILES = [
  'docs/LICENSING_SPEC.md',
  'docs/api/licensing.openapi.yaml',
  'docs/licensing/test-vectors.json',
  'clients/README.md',
  'clients/node/axiom-licence.js',
  'clients/dotnet/AxiomLicence.cs',
  'clients/dotnet/vectors/Program.cs',
  'clients/dotnet/vectors/Vectors.csproj',
];

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function sync(source) {
  const git = (...args) => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim();
  const commit = git('rev-parse', 'HEAD');
  const dirty = git('status', '--porcelain', '--', ...FILES);
  if (dirty) throw new Error(`The website checkout has uncommitted changes to licensing files:\n${dirty}`);

  fs.rmSync(TARGET, { recursive: true, force: true });
  const files = {};
  for (const rel of FILES) {
    const to = path.join(TARGET, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(source, rel), to);
    files[rel] = sha256(to);
  }
  const spec = JSON.parse(fs.readFileSync(path.join(TARGET, 'docs/licensing/test-vectors.json'), 'utf8')).spec;
  fs.writeFileSync(MANIFEST, `${JSON.stringify({ source: SOURCE_REPOSITORY, commit, spec, files }, null, 2)}\n`);
  return { commit, count: FILES.length };
}

if (require.main === module) {
  const source = process.argv[2];
  if (!source) {
    console.error('Usage: npm run sync-licensing -- <path to a checkout of the Axiom website>');
    process.exit(1);
  }
  try {
    const { commit, count } = sync(path.resolve(source));
    console.log(`Copied ${count} licensing files from ${SOURCE_REPOSITORY} at ${commit.slice(0, 12)}. Run npm test, then commit.`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = { FILES, TARGET, MANIFEST, sha256 };
