# Axiom licensing: everything an app needs

Every app Axiom IT Solution builds checks its licence with the Axiom back office under the **Licence Validation
Spec v1** (`axiom-licensing/1`). This folder holds the spec and everything that goes with it, so a repository made
from the framework (or pointed at it) has the rules, the contract, the reference clients and the test vectors without
looking anywhere else.

| What | Where |
|---|---|
| The spec: rules, lifecycle, the check, the token, offline rules, screens, security, privacy, conformance checklist | [axiom-website/docs/LICENSING_SPEC.md](axiom-website/docs/LICENSING_SPEC.md) |
| The check as OpenAPI | [axiom-website/docs/api/licensing.openapi.yaml](axiom-website/docs/api/licensing.openapi.yaml) |
| Test vectors every client must pass (signed with a published, test-only key) | [axiom-website/docs/licensing/test-vectors.json](axiom-website/docs/licensing/test-vectors.json) |
| Reference client for Node.js and Electron (the one this framework runs on) | [axiom-website/clients/node/axiom-licence.js](axiom-website/clients/node/axiom-licence.js) |
| Reference client for .NET and Windows, with its vector runner | [axiom-website/clients/dotnet/](axiom-website/clients/dotnet/) |
| How this framework uses them, and what an app made from it must set | [../docs/LICENSING.md](../docs/LICENSING.md) |
| The settings built into an app: app code, issuer, pinned public keys | [../src/content/licensing.js](../src/content/licensing.js) |

## Which part do I need?

* **A web app made from this framework:** nothing in this folder needs touching. Follow
  [docs/LICENSING.md](../docs/LICENSING.md): set the app code, deploy with the licence key.
* **A Node.js or Electron app that is not built on the framework:** copy `axiom-website/clients/node/axiom-licence.js`
  into the app unchanged, pin the public keys from `src/content/licensing.js`, and follow §8 of the spec.
* **A Windows app (.NET):** copy `axiom-website/clients/dotnet/AxiomLicence.cs` unchanged and follow §8 of the spec.
* **Another language:** port the client, pass every test vector (§10) and follow §5 and §6.

Before an app's first customer release, tick the conformance checklist in §11 of the spec.

## These files are copies

The source of truth is the Axiom website repository (`Stefs-Time/axiom-website`). The files under `axiom-website/`
keep their paths from that repository, so the links inside them work, and are **never edited here**.
[MANIFEST.json](MANIFEST.json) records the commit they came from and a checksum of each; `npm test` fails if a copy
was changed or a test vector no longer passes.

To take a newer version, with a checkout of the website next to this repository:

```
npm run sync-licensing -- ../axiom-website
npm test
```

Then release a framework version, so every app receives it with its next framework update.

Three links in the spec point at website documents that are not copied (`docs/api/README.md`, `docs/RUNBOOK.md`):
they describe how the back office is run, not what an app must do.
