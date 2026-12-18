'use strict';
// Licensing settings that are built into the app (Licence Validation Spec v1, §8). None of them are secret.
// The licence key is the only credential and is never written here: it is the LICENCE_KEY variable of each deployment.
// See docs/LICENSING.md.
module.exports = Object.freeze({
  // This app's code from the Axiom back office (Admin → Licensing → Register an app), e.g. 'gate-access'.
  // 2 to 40 lowercase letters, digits and hyphens. It never changes once the app is registered.
  // Axiom Mail must be registered under exactly this code before a deployment is given a LICENCE_KEY.
  appCode: 'axiom-mail',

  // The back office that signs licence answers. Every Axiom app uses the same one.
  issuer: 'https://web.axiom-it.co.za',

  // The back office's public signing keys, pinned by key ID (Admin → Licensing shows them as PEM). They are the
  // same for every Axiom app, so they are kept in the framework and reach each app with a framework update.
  // During a key rotation both the current and the next key are listed. Never download keys at run time.
  //
  //   'axl-2026-12': `-----BEGIN PUBLIC KEY-----
  //   MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE...
  //   -----END PUBLIC KEY-----`,
  publicKeys: Object.freeze({}),
});
