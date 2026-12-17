# Axiom licence clients

Reference implementations of the Licence Validation Spec (`axiom-licensing/1`, [docs/LICENSING_SPEC.md](../docs/LICENSING_SPEC.md)).
Every Axiom app copies one of these files in unchanged. They are not published as packages: the file in this
repository is the source of truth, and a change here is reviewed like any other change to licensing.

| Platform | File | Needs | Tested by |
|---|---|---|---|
| Node.js, Electron | [`node/axiom-licence.js`](node/axiom-licence.js) | Node 18+, no packages | `npm test` (`test/licensing.test.js`): test vectors and end to end against the real back office |
| .NET 6+, Windows (WinForms, WPF, services) | [`dotnet/AxiomLicence.cs`](dotnet/AxiomLicence.cs) | Built-in APIs only. .NET Framework 4.7.2/4.8: C# 8+ and the `System.Text.Json` package | `dotnet run --project clients/dotnet/vectors -- docs/licensing/test-vectors.json` |

What each client does for the app: keeps a random installation ID, calls the check on every launch, verifies the
signed answer against the pinned keys, saves it, runs on it while offline until it expires, re-checks in the
background with backoff, notices a clock wound back, refuses development licences in release builds, and returns the
text for the licence screens. The app supplies the settings (§8 of the spec) and draws the screens (§7).

A port to another language must pass every vector in [docs/licensing/test-vectors.json](../docs/licensing/test-vectors.json)
and follow the launch, offline and background rules in §5 and §6.
