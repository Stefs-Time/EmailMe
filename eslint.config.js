'use strict';
// ESLint's recommended rules for CommonJS on Node 22, plus the browser scripts in public/js.
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  // licensing/ holds unchanged copies from the Axiom website repository (see licensing/README.md).
  { ignores: ['node_modules/**', 'coverage/**', 'licensing/**', 'legacy/**'] },
  js.configs.recommended,
  {
    files: ['src/**/*.js', 'scripts/**/*.js', 'test/**/*.js', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs', globals: { ...globals.node } },
  },
  {
    files: ['public/js/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: { ...globals.browser, ...globals.serviceworker } },
  },
  {
    // The working screens of Axiom Mail are ES modules; bootstrap is the global from the vendor bundle.
    files: ['public/js/mail/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.browser, bootstrap: 'readonly' } },
  },
  {
    rules: {
      'no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
];
