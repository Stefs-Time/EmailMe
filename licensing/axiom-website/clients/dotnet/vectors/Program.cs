// Conformance check for the .NET port: every vector in docs/licensing/test-vectors.json must give the expected result.
using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using Axiom.Licensing;

var path = args.Length > 0 ? args[0] : Path.Combine(AppContext.BaseDirectory, "../../../../../../docs/licensing/test-vectors.json");
using var doc = JsonDocument.Parse(File.ReadAllText(path));
var ctx = doc.RootElement.GetProperty("context");
var keys = new Dictionary<string, ECDsa>();
foreach (var k in ctx.GetProperty("pinnedKeys").EnumerateObject()) keys[k.Name] = AxiomLicenceVerifier.LoadPublicKey(k.Value.GetString()!);
int failed = 0, total = 0;
foreach (var v in doc.RootElement.GetProperty("vectors").EnumerateArray())
{
    total++;
    var allowDev = v.GetProperty("options").TryGetProperty("allowDevelopment", out var ad) && ad.GetBoolean();
    var r = AxiomLicenceVerifier.Verify(v.GetProperty("token").GetString()!, keys, ctx.GetProperty("issuer").GetString()!, ctx.GetProperty("appCode").GetString()!,
        ctx.GetProperty("instanceId").GetString()!, ctx.GetProperty("licenceKey").GetString()!, ctx.GetProperty("now").GetInt64(), allowDev);
    var expect = v.GetProperty("expect");
    bool pass = r.Ok == expect.GetProperty("ok").GetBoolean() && (r.Ok
        ? r.Claims!.Run == expect.GetProperty("run").GetBoolean() && r.Claims.Status == expect.GetProperty("status").GetString()
        : r.Error == expect.GetProperty("error").GetString());
    if (!pass) { failed++; Console.WriteLine($"FAIL {v.GetProperty("name").GetString()}: got {(r.Ok ? r.Claims!.Status : r.Error)}"); }
}
Console.WriteLine($"{total - failed} of {total} vectors passed");
return failed == 0 ? 0 : 1;
