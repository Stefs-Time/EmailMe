# Licensing

Each customer deployment checks its licence with the Axiom website.

## The call

```
POST {AXIOM_LICENCE_API_URL}/licences/validate
Authorization: Bearer {AXIOM_LICENCE_API_KEY}        (an ax_live_ key with the licences:validate scope)
Content-Type: application/json

{ "licenceKey": "{LICENCE_KEY}", "productCode": "{PRODUCT_CODE}" }
```

The website always answers `200` with `{ "success": true, "data": { "valid", "status", "reason", "licenceId",
"productCode", "modules", "expiresAt", "noticeEndsAt", "checkedAt" } }`. `status` is one of `active`, `notice`,
`suspended`, `revoked`, `expired` or `unknown`.

The app checks at start-up, then every `LICENCE_CHECK_MINUTES` (60 by default). Until the first success it retries
every minute. Requests never wait for the website: they read the state held in memory.

## What the app does

| Situation | Mode | Effect |
|---|---|---|
| `LICENCE_KEY` not set | off | Nothing is restricted (local work, the framework itself) |
| `active` | active | Normal |
| `notice` | notice | Normal, with a banner for administrators showing the reason and when notice ends |
| `suspended`, `revoked`, `expired`, `unknown`, or a different product | blocked | Read-only: sign-in, reading and export work; every change is refused with `403 LICENCE_BLOCKED` |
| Website unreachable or answers strangely | unchanged | The last good answer stands for `LICENCE_GRACE_DAYS` (7 by default); after that, blocked |
| Never confirmed since install | blocked | Until the first good answer |

Every change of mode is written to the audit log. Axiom support can press **Check now** on `/admin/licence`, also while
the app is read-only, so a restored licence unlocks the app at once instead of at the next scheduled check.

`licence.hasModule('name')` tells a feature whether the licence includes a module.

## Set-up for a customer

1. On the Axiom website, issue the licence for the customer and product, and create an API key with only the
   `licences:validate` scope for this deployment.
2. In the Railway service: `LICENCE_KEY`, `AXIOM_LICENCE_API_URL`, `AXIOM_LICENCE_API_KEY`, `PRODUCT_CODE`,
   `LICENCE_REQUIRED=true`.
3. Deploy and open `/admin/licence` to confirm it says Active.

## Not yet

The website's answers are not signed. The app relies on HTTPS and the API key. If signed answers are added on the
website later, verify the signature in `callWebsite()` in `src/services/licence.js` before trusting the answer.
