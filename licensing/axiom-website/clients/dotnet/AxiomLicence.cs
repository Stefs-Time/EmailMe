// Axiom licence client for .NET and Windows apps: port of clients/node/axiom-licence.js, implementing the
// Licence Validation Spec v1 (docs/LICENSING_SPEC.md). One file, built-in APIs only (System.Security.Cryptography,
// System.Text.Json, HttpClient). Targets .NET 6+; on .NET Framework 4.7.2/4.8 set LangVersion 8+ and add the
// System.Text.Json package.
// Copy it into the app as is; do not edit it per app.
//
//   var licence = new AxiomLicenceClient(new AxiomLicenceOptions {
//       AppCode = "pos-liquor",
//       LicenceKey = settings.LicenceKey,                                  // entered by the installer
//       PublicKeys = { ["axl-2026-12"] = PinnedPem },                       // pinned in the build; never downloaded
//       StateFile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
//                                "Axiom", "pos-liquor", "licence.json"),
//       AppVersion = "1.4.2",
//   });
//   licence.Changed += (s, state) => { if (!state.Run) ShowLicenceScreen(AxiomLicenceScreen.For(state)); };
//   var state = await licence.StartAsync();                               // every launch
//   if (!state.Run) { ShowLicenceScreen(AxiomLicenceScreen.For(state)); return; }   // refuse to start
#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Axiom.Licensing
{
    public static class AxiomLicenceConstants
    {
        public const int SpecVersion = 1;
        public const string TokenType = "axl+jwt";
        public const int ClockSkewSeconds = 300;
        public const string DefaultIssuer = "https://web.axiom-it.co.za";
        public const string DefaultCheckUrl = DefaultIssuer + "/api/licensing/v1/check";
        public const string ContactCompany = "Axiom IT Solution";
        public const string ContactEmail = "info@axiom-it.co.za";
    }

    /// <summary>The verified content of a licence token (spec §4.2).</summary>
    public sealed class AxiomLicenceClaims
    {
        public string Status { get; set; } = "";
        public bool Run { get; set; }
        public string? Message { get; set; }
        public string Environment { get; set; } = "production";
        public long IssuedAt { get; set; }
        public long ExpiresAt { get; set; }
        public int RefreshSeconds { get; set; }
        public string? Nonce { get; set; }
        public JsonElement? Licence { get; set; }
    }

    public sealed class AxiomVerifyResult
    {
        public bool Ok { get; set; }
        public string? Error { get; set; }
        public AxiomLicenceClaims? Claims { get; set; }
        internal static AxiomVerifyResult Fail(string e) => new AxiomVerifyResult { Ok = false, Error = e };
    }

    /// <summary>Pure token verification (spec §4.3). No I/O.</summary>
    public static class AxiomLicenceVerifier
    {
        static readonly HashSet<string> Runnable = new HashSet<string> { "active", "notice" };

        public static string KeyFingerprint(string licenceKey)
        {
            using var sha = SHA256.Create();
            return Base64Url(sha.ComputeHash(Encoding.UTF8.GetBytes(licenceKey ?? ""))).Substring(0, 22);
        }

        /// <summary>Loads a P-256 public key from SPKI PEM ("-----BEGIN PUBLIC KEY-----").</summary>
        public static ECDsa LoadPublicKey(string pem)
        {
            var b64 = new StringBuilder();
            foreach (var line in pem.Split('\n'))
            {
                var l = line.Trim();
                if (l.Length == 0 || l.StartsWith("-----")) continue;
                b64.Append(l);
            }
            var der = Convert.FromBase64String(b64.ToString());
            // A P-256 SubjectPublicKeyInfo is always 91 bytes: a fixed 27-byte prefix, then 0x04 || X || Y.
            // Parsed by hand so the same code runs on .NET Framework 4.7.2+ (no ImportSubjectPublicKeyInfo there).
            byte[] prefix = { 0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01, 0x06, 0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04 };
            if (der.Length != 91) throw new CryptographicException("Not a P-256 public key");
            for (int i = 0; i < prefix.Length; i++) if (der[i] != prefix[i]) throw new CryptographicException("Not a P-256 public key");
            var x = new byte[32]; var y = new byte[32];
            Buffer.BlockCopy(der, 27, x, 0, 32);
            Buffer.BlockCopy(der, 59, y, 0, 32);
            return ECDsa.Create(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, Q = new ECPoint { X = x, Y = y } });
        }

        public static AxiomVerifyResult Verify(string token, IReadOnlyDictionary<string, ECDsa> publicKeys, string issuer,
            string appCode, string instanceId, string licenceKey, long now, bool allowDevelopment = false)
        {
            if (token == null || token.Length > 8192) return AxiomVerifyResult.Fail("malformed");
            var parts = token.Split('.');
            if (parts.Length != 3) return AxiomVerifyResult.Fail("malformed");
            JsonElement header, claims;
            try
            {
                header = JsonDocument.Parse(FromBase64Url(parts[0])).RootElement;
                claims = JsonDocument.Parse(FromBase64Url(parts[1])).RootElement;
            }
            catch (Exception) { return AxiomVerifyResult.Fail("malformed"); }
            if (header.ValueKind != JsonValueKind.Object || claims.ValueKind != JsonValueKind.Object) return AxiomVerifyResult.Fail("malformed");
            if (Str(header, "alg") != "ES256" || Str(header, "typ") != AxiomLicenceConstants.TokenType) return AxiomVerifyResult.Fail("unsupported_algorithm");
            var kid = Str(header, "kid");
            if (kid == null || !publicKeys.TryGetValue(kid, out var key)) return AxiomVerifyResult.Fail("unknown_key");
            byte[] sig;
            try { sig = FromBase64Url(parts[2]); } catch (Exception) { return AxiomVerifyResult.Fail("bad_signature"); }
            if (sig.Length != 64) return AxiomVerifyResult.Fail("bad_signature");
            // .NET's ECDsa.VerifyData takes the IEEE P1363 (r||s) signature format, which is what ES256 uses.
            if (!key.VerifyData(Encoding.ASCII.GetBytes(parts[0] + "." + parts[1]), sig, HashAlgorithmName.SHA256))
                return AxiomVerifyResult.Fail("bad_signature");

            if (Int(claims, "ver") != AxiomLicenceConstants.SpecVersion) return AxiomVerifyResult.Fail("unsupported_version");
            if (Str(claims, "iss") != issuer) return AxiomVerifyResult.Fail("wrong_issuer");
            if (Str(claims, "aud") != appCode) return AxiomVerifyResult.Fail("wrong_app");
            if (!string.Equals(Str(claims, "inst"), instanceId, StringComparison.OrdinalIgnoreCase)) return AxiomVerifyResult.Fail("wrong_instance");
            if (Str(claims, "kfp") != KeyFingerprint(licenceKey)) return AxiomVerifyResult.Fail("wrong_key");
            long? iat = Int(claims, "iat"), nbf = Int(claims, "nbf"), exp = Int(claims, "exp");
            if (iat == null || nbf == null || exp == null) return AxiomVerifyResult.Fail("malformed");
            if (now + AxiomLicenceConstants.ClockSkewSeconds < nbf) return AxiomVerifyResult.Fail("not_yet_valid");
            if (now - AxiomLicenceConstants.ClockSkewSeconds >= exp) return AxiomVerifyResult.Fail("expired");
            if (!claims.TryGetProperty("run", out var runEl) || (runEl.ValueKind != JsonValueKind.True && runEl.ValueKind != JsonValueKind.False)) return AxiomVerifyResult.Fail("malformed");
            var st = Str(claims, "st");
            if (st == null) return AxiomVerifyResult.Fail("malformed");
            bool run = runEl.GetBoolean();
            if (run && !Runnable.Contains(st)) return AxiomVerifyResult.Fail("malformed");
            var env = Str(claims, "env") ?? "production";
            if (env == "development" && !allowDevelopment) return AxiomVerifyResult.Fail("development_not_allowed");
            var rfs = Int(claims, "rfs");
            return new AxiomVerifyResult
            {
                Ok = true,
                Claims = new AxiomLicenceClaims
                {
                    Status = st, Run = run, Message = Str(claims, "msg"), Environment = env, IssuedAt = iat.Value, ExpiresAt = exp.Value,
                    RefreshSeconds = rfs != null && rfs >= 300 ? (int)rfs : 6 * 3600, Nonce = Str(claims, "nonce"),
                    Licence = claims.TryGetProperty("lic", out var lic) && lic.ValueKind == JsonValueKind.Object ? lic.Clone() : (JsonElement?)null,
                },
            };
        }

        static string? Str(JsonElement o, string name) => o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        static long? Int(JsonElement o, string name) => o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n) ? n : (long?)null;

        public static string Base64Url(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        public static byte[] FromBase64Url(string s)
        {
            foreach (var c in s) if (!(char.IsLetterOrDigit(c) && c < 128) && c != '-' && c != '_') throw new FormatException("not base64url");
            var t = s.Replace('-', '+').Replace('_', '/');
            return Convert.FromBase64String(t + new string('=', (4 - t.Length % 4) % 4));
        }
    }

    public sealed class AxiomLicenceState
    {
        public bool Run { get; set; }
        public string Status { get; set; } = "";
        public string? Message { get; set; }
        public bool Offline { get; set; }
        public DateTimeOffset? ExpiresAt { get; set; }
        public JsonElement? Licence { get; set; }
        public int RefreshSeconds { get; set; } = 6 * 3600;
    }

    public sealed class AxiomLicenceOptions
    {
        public string AppCode { get; set; } = "";
        public string? LicenceKey { get; set; }
        public Dictionary<string, string> PublicKeys { get; set; } = new Dictionary<string, string>();
        public string StateFile { get; set; } = "";
        public string? AppVersion { get; set; }
        public string Platform { get; set; } = "windows";
        public string Issuer { get; set; } = AxiomLicenceConstants.DefaultIssuer;
        public string CheckUrl { get; set; } = AxiomLicenceConstants.DefaultCheckUrl;
        /// <summary>Only true in debug builds (spec §2.1): release builds refuse development licences.</summary>
        public bool AllowDevelopment { get; set; }
        public TimeSpan LaunchTimeout { get; set; } = TimeSpan.FromSeconds(5);
        public TimeSpan FirstRunTimeout { get; set; } = TimeSpan.FromSeconds(15);
        public HttpMessageHandler? Handler { get; set; }
        public Func<DateTimeOffset> Clock { get; set; } = () => DateTimeOffset.UtcNow;
    }

    /// <summary>Checks on start, re-checks in the background, runs on the last good token while offline (spec §5-§6).</summary>
    public sealed class AxiomLicenceClient : IDisposable
    {
        readonly AxiomLicenceOptions o;
        readonly Dictionary<string, ECDsa> keys = new Dictionary<string, ECDsa>();
        readonly HttpClient http;
        readonly Random random = new Random();
        StoredState stored;
        Timer? timer;
        int failures;
        public AxiomLicenceState? State { get; private set; }
        public string InstanceId => stored.InstanceId;
        public event EventHandler<AxiomLicenceState>? Changed;

        sealed class StoredState { public string InstanceId { get; set; } = Guid.NewGuid().ToString(); public string? Token { get; set; } public long LastSeen { get; set; } }

        public AxiomLicenceClient(AxiomLicenceOptions options)
        {
            o = options;
            if (string.IsNullOrEmpty(o.AppCode) || string.IsNullOrEmpty(o.StateFile) || o.PublicKeys.Count == 0) throw new ArgumentException("AppCode, StateFile and at least one pinned public key are required");
            if (!o.CheckUrl.StartsWith("https://", StringComparison.Ordinal)) throw new ArgumentException("CheckUrl must be https");
            foreach (var kv in o.PublicKeys) keys[kv.Key] = AxiomLicenceVerifier.LoadPublicKey(kv.Value);
            http = o.Handler != null ? new HttpClient(o.Handler) : new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });
            stored = Load();
        }

        long Now => o.Clock().ToUnixTimeSeconds();

        StoredState Load()
        {
            try
            {
                var s = JsonSerializer.Deserialize<StoredState>(File.ReadAllText(o.StateFile));
                if (s != null && Guid.TryParse(s.InstanceId, out _)) return s;
            }
            catch (Exception) { /* first run or unreadable: start fresh */ }
            return new StoredState();
        }

        void Save()
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(o.StateFile)!);
                var tmp = o.StateFile + ".tmp";
                File.WriteAllText(tmp, JsonSerializer.Serialize(stored));
                if (File.Exists(o.StateFile)) File.Replace(tmp, o.StateFile, null); else File.Move(tmp, o.StateFile);
            }
            catch (Exception) { /* the app keeps working; it will check online next launch */ }
        }

        AxiomVerifyResult VerifyToken(string token) =>
            AxiomLicenceVerifier.Verify(token, keys, o.Issuer, o.AppCode, stored.InstanceId, o.LicenceKey ?? "", Now, o.AllowDevelopment);

        static AxiomLicenceState From(AxiomLicenceClaims c, bool offline) => new AxiomLicenceState
        {
            Run = c.Run, Status = c.Status, Message = c.Message, Offline = offline,
            ExpiresAt = DateTimeOffset.FromUnixTimeSeconds(c.ExpiresAt), Licence = c.Licence, RefreshSeconds = c.RefreshSeconds,
        };

        // A genuine development licence in a release build: a definite refusal, not a connection problem (spec §2.2).
        static AxiomLicenceState DevelopmentRefusal(bool offline) => new AxiomLicenceState
        {
            Run = false, Status = "development_not_allowed", Offline = offline,
            Message = "This is a development licence. It does not work in a release build: enter the customer's licence key.",
        };

        AxiomLicenceState OfflineState(string why)
        {
            if (string.IsNullOrEmpty(o.LicenceKey)) return new AxiomLicenceState { Run = false, Status = "not_configured", Offline = true };
            if (stored.LastSeen > 0 && Now + AxiomLicenceConstants.ClockSkewSeconds < stored.LastSeen)
                return new AxiomLicenceState { Run = false, Status = "unverified", Offline = true, Message = "The computer's date and time look wrong. Correct them and connect to the internet." };
            if (stored.Token != null)
            {
                var v = VerifyToken(stored.Token);
                if (v.Ok) return From(v.Claims!, true);
                if (v.Error == "development_not_allowed") return DevelopmentRefusal(true);
            }
            return new AxiomLicenceState { Run = false, Status = "unverified", Offline = true, Message = $"Couldn't reach {AxiomLicenceConstants.ContactCompany} to check the licence ({why}). Connect to the internet and try again." };
        }

        async Task<(AxiomLicenceState? state, string? failed, int retryAfter)> CheckOnlineAsync(TimeSpan timeout)
        {
            if (string.IsNullOrEmpty(o.LicenceKey)) return (null, "no licence key", 0);
            var nonceBytes = new byte[18];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(nonceBytes);
            var nonce = AxiomLicenceVerifier.Base64Url(nonceBytes);
            var body = JsonSerializer.Serialize(new { licenceKey = o.LicenceKey, appCode = o.AppCode, instanceId = stored.InstanceId, nonce, appVersion = o.AppVersion, platform = o.Platform });
            try
            {
                using var cts = new CancellationTokenSource(timeout);
                using var req = new HttpRequestMessage(HttpMethod.Post, o.CheckUrl) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
                req.Headers.UserAgent.ParseAdd("axiom-licence-dotnet/1");
                using var res = await http.SendAsync(req, cts.Token).ConfigureAwait(false);
                if ((int)res.StatusCode == 429) return (null, "rate limited", (int)(res.Headers.RetryAfter?.Delta?.TotalSeconds ?? 0));
                if (res.StatusCode != HttpStatusCode.OK) return (null, "HTTP " + (int)res.StatusCode, 0);
                var json = await res.Content.ReadAsStringAsync().ConfigureAwait(false);
                string? token = null;
                using (var doc = JsonDocument.Parse(json))
                    if (doc.RootElement.TryGetProperty("data", out var d) && d.TryGetProperty("token", out var t) && t.ValueKind == JsonValueKind.String) token = t.GetString();
                if (token == null) return (null, "unreadable answer", 0);
                var v = VerifyToken(token);
                if (!v.Ok && v.Error == "development_not_allowed") return (DevelopmentRefusal(false), null, 0);
                if (!v.Ok) return (null, "answer not trusted (" + v.Error + ")", 0);
                if (v.Claims!.Nonce != nonce) return (null, "answer not trusted (nonce)", 0);
                stored.Token = token;
                stored.LastSeen = Math.Max(stored.LastSeen, v.Claims.IssuedAt);
                Save();
                return (From(v.Claims, false), null, 0);
            }
            catch (Exception e) when (e is HttpRequestException || e is TaskCanceledException || e is JsonException)
            {
                return (null, e is TaskCanceledException ? "timed out" : "network", 0);
            }
        }

        void Publish(AxiomLicenceState next)
        {
            var prev = State;
            State = next;
            if (prev != null && (prev.Run != next.Run || prev.Status != next.Status || prev.Offline != next.Offline)) Changed?.Invoke(this, next);
        }

        void Schedule(TimeSpan due)
        {
            timer?.Dispose();
            timer = new Timer(async _ => await BackgroundCheckAsync().ConfigureAwait(false), null, due, Timeout.InfiniteTimeSpan);
        }

        TimeSpan Jitter(double ms, double spread) => TimeSpan.FromMilliseconds(ms * (1 - spread + random.NextDouble() * 2 * spread));

        async Task BackgroundCheckAsync()
        {
            var (state, failed, retryAfter) = await CheckOnlineAsync(TimeSpan.FromSeconds(15)).ConfigureAwait(false);
            if (state != null)
            {
                failures = 0;
                Publish(state);
                Schedule(Jitter(state.RefreshSeconds * 1000.0, 0.1));
                return;
            }
            failures++;
            Publish(OfflineState(failed ?? "unknown"));
            var backoff = Math.Min(3_600_000.0, 60_000.0 * Math.Pow(2, Math.Min(failures - 1, 6)));
            var due = Jitter(backoff, 0.2);
            if (retryAfter * 1000.0 > due.TotalMilliseconds) due = TimeSpan.FromSeconds(retryAfter);
            Schedule(due);
        }

        /// <summary>Checks now (every launch, spec §5) and starts background re-checks.</summary>
        public async Task<AxiomLicenceState> StartAsync()
        {
            if (!File.Exists(o.StateFile)) Save();
            var (state, failed, _) = await CheckOnlineAsync(stored.Token != null ? o.LaunchTimeout : o.FirstRunTimeout).ConfigureAwait(false);
            if (state != null) { State = state; Schedule(Jitter(state.RefreshSeconds * 1000.0, 0.1)); }
            else { State = OfflineState(failed ?? "unknown"); failures = 1; Schedule(Jitter(60_000, 0.2)); }
            return State;
        }

        /// <summary>For the "Try again" button on the licence screen.</summary>
        public async Task<AxiomLicenceState> RetryAsync() { await BackgroundCheckAsync().ConfigureAwait(false); return State!; }

        public void Dispose() { timer?.Dispose(); http.Dispose(); foreach (var k in keys.Values) k.Dispose(); }
    }

    /// <summary>Text for the licence screens (spec §7).</summary>
    public sealed class AxiomLicenceScreen
    {
        public string Kind { get; set; } = "";   // blocked | retry | setup | banner
        public string Title { get; set; } = "";
        public string Body { get; set; } = "";
        public string Contact { get; set; } = $"Contact {AxiomLicenceConstants.ContactCompany}: {AxiomLicenceConstants.ContactEmail}";

        public static AxiomLicenceScreen? For(AxiomLicenceState s)
        {
            if (s.Run && s.Status == "notice") return new AxiomLicenceScreen { Kind = "banner", Title = "Account notice", Body = s.Message ?? "This account has an overdue invoice." };
            if (s.Run && s.Offline && s.ExpiresAt is DateTimeOffset e && (e - DateTimeOffset.UtcNow).TotalHours < 48)
                return new AxiomLicenceScreen { Kind = "banner", Title = "Licence check needed", Body = $"This computer has not reached {AxiomLicenceConstants.ContactCompany} for a while. Connect to the internet within {Math.Max(1, (int)(e - DateTimeOffset.UtcNow).TotalHours)} hours to keep working." };
            if (s.Run) return null;
            if (s.Status == "unverified") return new AxiomLicenceScreen { Kind = "retry", Title = "Licence could not be checked", Body = s.Message ?? "Connect to the internet and try again." };
            if (s.Status == "not_configured") return new AxiomLicenceScreen { Kind = "setup", Title = "Licence key needed", Body = "Enter the licence key you received from Axiom IT Solution." };
            return new AxiomLicenceScreen { Kind = "blocked", Title = "Contact Axiom IT Solution", Body = s.Message ?? "This licence is not valid." };
        }
    }
}
