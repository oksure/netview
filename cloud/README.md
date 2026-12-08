# Optional Private Cloud

Accounts (GitHub or Google sign-in) and private project storage. The module is
off by default: with `CLOUD_ENABLED` anything but `"true"`, `/api/cloud/status`
returns `{enabled:false}`, every other cloud route returns 503 without touching
D1 or R2, and the header shows no account menu. Nothing here provisions
resources, accesses credentials, or deploys anything.

## Integration Contract

`worker.js` routes `/api/cloud/*` to the subrouter before the generic `/api/*`
404, never forwarding to a remote host:

```js
import {handleCloud} from './cloud/worker.js';
if (path.startsWith('/api/cloud/')) return handleCloud(request, env);
```

`src/App.jsx` always mounts the menu. It asks `/api/cloud/status` once and
renders only when the answer is `enabled: true`, so one build serves both
enabled and disabled deployments. A failed, missing or non-JSON status (static
hosting, Vite dev server, foreign origin) keeps it hidden. Building with
`VITE_PRIVATE_PROJECTS=false` removes the menu and every cloud request as an
extra off switch.

The session state (status, sign-in popup, listeners) lives in a hook owned by the
app shell, so it survives the workspace remounting on a dataset switch; the menu
itself only renders it:

```jsx
const cloud = useCloudSession({enabled: import.meta.env.VITE_PRIVATE_PROJECTS !== 'false'});
// ...inside the remounting workspace:
<CloudMenu
  session={cloud}
  getSnapshot={() => ({graph, view})}
  onRestore={({graph, view}) => restoreSession(graph, view)}
/>
```

`getSnapshot` must return the shared `src/session.js` graph/view contract, not
the force renderer's mutable graph objects. `onRestore` must atomically replace
the graph and view using the same restore path as local sessions. It is called
only after `parseSession` has validated and rebuilt the downloaded data.
`stringifySession(graph, view)` validates uploads. The Worker stores bounded
opaque JSON and never renders or executes it.

The menu uses a native modal dialog styled with the shared `src/components/ui`
Button and Input. Signed out, it shows one button per provider that `/status`
lists ("GitHub로 로그인", "Google로 로그인"). Sign-in opens a popup in the click
gesture and sends it to the provider's authorization page. The opener accepts
only `netview-cloud-auth` messages from that exact window and its own origin,
then refetches session state; it never accepts account data from a message.
Because a provider page with opener isolation (COOP) can sever the popup's
opener, the menu also refetches status when the main window regains focus
after a sign-in started. Popup blocking is reported. Reopening the menu always
refetches status, and a Refresh button appears once signed in. If the host ever sets COOP itself, use `same-origin-allow-popups`.

## Shared Database And Bucket

- **D1:** the service's existing database `netview-lab-usage`, bound as `DB`.
  The module reads and writes only its own `cloud_*` tables and never the
  inference tables (`ai_daily_usage`, `ai_client_usage`) or credentials. The
  tables come from `migrations/0005_cloud_accounts.sql` and
  `migrations/0006_cloud_identities.sql`, with the quota raised by
  `migrations/0007_cloud_quota_10.sql`, share links added by
  `migrations/0008_cloud_shares.sql` and retired handles by
  `migrations/0009_cloud_retired_handles.sql` (all folded into `schema.sql` for
  fresh databases). Apply each once, in order, as one transactional batch.
  0005 only creates tables, indexes and triggers; 0006 rebuilds the account
  tables children-first, copying every row, so no cascade fires. 0007 only replaces the quota trigger; 0008 adds a column and a table; 0009 adds a table. D1 must support
  transactional `batch`, foreign keys, STRICT tables, triggers, and
  `INSERT`/`UPDATE`/`DELETE ... RETURNING`.
- **R2:** a dedicated private bucket `netview`, bound as `CLOUD_BUCKET`
  in `wrangler.jsonc`. Keep public `r2.dev` access disabled, attach no public
  custom domain, and do not expose it through another Worker. Do not configure
  lifecycle rules that delete live objects. There are no object URLs or presigned
  links. The one public read path is `GET /api/share/:handle/:slug`: it answers only
  for a live share of a ready project whose account is not being deleted, sends
  `no-store` and `noindex`, and is rate-limited per client by the `SHARE_LIMIT`
  binding (300 opens a minute per network and link). Because the binding is in
  `wrangler.jsonc`, the bucket must exist before the next deploy.

## Accounts And Identity

A sign-in identity is `(provider, provider_subject)`, never an email:

| Provider | Subject | Display name | Requested scope |
| --- | --- | --- | --- |
| GitHub | numeric user `id` | `login` | none (token must report no scope) |
| Google | OpenID `sub` from the userinfo endpoint | `name` (may be empty) | `openid profile` |

Each account gets a random internal `owner` UUID. Storage keys and session rows
use that UUID, so a provider id never appears in an object key. Identities live
in `cloud_identities`; each belongs to exactly one account, and an account holds
at most one identity per provider. Accounts are never merged by email. A signed-in
user links a second provider from the menu (`POST /oauth/:provider/link`): the
callback adds the identity only if the browser still holds a live session of the
same account and the identity belongs to no other account (`identity_in_use`).
Unlinking removes one identity and keeps the account, its projects and the current
session; other sessions opened through that identity end. The last identity cannot
be removed (`last_identity`). An unlinked
identity that signs in again gets a new, empty account.
Display names are stripped of control, zero-width and bidi override characters
and bounded to 100 characters. Email, profile picture and every other provider
field are discarded. No provider token is stored; the temporary access token
exists only during the callback request.

GitHub fails closed on a token that reports any scope. Google fails closed on
any granted scope beyond `openid` and `profile` (Google reports `profile` as
`https://www.googleapis.com/auth/userinfo.profile`), so an email scope also
fails. Both use PKCE S256 and a one-use, hashed, cookie-bound state that is
recorded with its provider, so a state started for one provider cannot be
consumed at the other's callback. A provider error (for example cancelled
consent) consumes the state and never reaches the token endpoint.

## Configuration

| Name | Kind | Value |
| --- | --- | --- |
| `CLOUD_ENABLED` | var | `"true"` to enable |
| `NETVIEW_CLIENT_SALT` | **secret** | 32+ random characters, shared with the AI cap; keys the per-client sign-in limit. Without it, a sign-in that carries `CF-Connecting-IP` fails closed |
| `CLOUD_ORIGIN` | var | `https://netview.hwpark.net` (exact HTTPS origin, no slash) |
| `CLOUD_GITHUB_CLIENT_ID` | secret | GitHub OAuth App client ID (set with `wrangler secret put`, not committed) |
| `CLOUD_GITHUB_CLIENT_SECRET` | **secret** | GitHub OAuth App client secret |
| `NETVIEW_GOOGLE_CLIENT_ID` | secret | Google OAuth web client ID (set with `wrangler secret put`, not committed) |
| `NETVIEW_GOOGLE_CLIENT_SECRET` | **secret** | Google OAuth client secret |
| `DB` | D1 binding | `netview-lab-usage` (shared) |
| `CLOUD_BUCKET` | R2 binding | `netview` |

A provider is offered only when its client ID and a secret of at least 20
characters are both present; `/status` lists the available providers. With no
provider configured the module reports `enabled:false`. Secrets go in Worker
secrets only, never source, frontend variables, committed files or assets.

Fixed callback URLs, which must be registered exactly at each provider:

- `https://netview.hwpark.net/api/cloud/oauth/github/callback`
- `https://netview.hwpark.net/api/cloud/oauth/google/callback`

Use a dedicated GitHub OAuth App (homepage `https://netview.hwpark.net`) for this
feature; do not reuse another application's client. On `*.workers.dev` and any
other host the origin does not match `CLOUD_ORIGIN`. With cloud enabled, the JSON
routes answer 403 and the OAuth callback answers 400 (`invalid_oauth_state`), so
the menu stays hidden. Do not enable cloud
on previews unless they have their own origin, OAuth clients and storage.

Secret/binding checks cannot prove a bucket is private: the operator must verify
its access settings before enabling the feature. No live OAuth or Cloudflare
acceptance test has been performed; verify the real provider apps, PKCE,
cookie/popup behavior, R2 privacy and the D1 migration before enabling.

## Enabling (operator steps)

1. Check that the shared D1 has no older `cloud_*` tables (the migration keeps an
   existing table as it is):
   `npx wrangler d1 execute netview-lab-usage --remote --command "SELECT name FROM sqlite_schema WHERE name LIKE 'cloud%'"`
2. Apply the migrations in order:
   `npx wrangler d1 execute netview-lab-usage --remote --file migrations/0005_cloud_accounts.sql`, then
   `npx wrangler d1 execute netview-lab-usage --remote --file migrations/0006_cloud_identities.sql`, then
   `npx wrangler d1 execute netview-lab-usage --remote --file migrations/0007_cloud_quota_10.sql`, then
   `npx wrangler d1 execute netview-lab-usage --remote --file migrations/0008_cloud_shares.sql`, then
   `npx wrangler d1 execute netview-lab-usage --remote --file migrations/0009_cloud_retired_handles.sql`.
   0006 removes columns an older Worker reads: on a live deployment either set
   `CLOUD_ENABLED` to `"false"` first, or deploy the matching Worker right after
   applying it (cloud requests fail with 503 in between; no data is lost).
3. Create the private bucket before any deploy: `npx wrangler r2 bucket create netview`,
   then confirm public access stays disabled.
4. Make sure `NETVIEW_CLIENT_SALT` is set (`npx wrangler secret list`); sign-in
   starts fail closed without it. Register the GitHub OAuth App with the github callback above, then set
   `npx wrangler secret put CLOUD_GITHUB_CLIENT_ID` and
   `npx wrangler secret put CLOUD_GITHUB_CLIENT_SECRET`.
5. Register a Google OAuth web client (scopes `openid profile` only) with the
   google callback above, then set `npx wrangler secret put NETVIEW_GOOGLE_CLIENT_ID`
   and `npx wrangler secret put NETVIEW_GOOGLE_CLIENT_SECRET`. A provider appears
   only when both its ID and secret are set.
6. Deploy with `CLOUD_ENABLED` still `"false"` and confirm `/api/cloud/status`
   returns `enabled:false`. Then set `"CLOUD_ENABLED": "true"`, deploy, and
   sign in once with each provider.

## API And Limits

All endpoints are same-origin and `Cache-Control: no-store, private`. Mutations
require an exact `Origin` header; reads reject foreign Origin/Fetch-Site headers.
There is no CORS opt-in. Owner IDs and storage keys never come from the client.

| Method | Path under `/api/cloud` | Result |
| --- | --- | --- |
| GET | `/status` | Enabled state, available providers, current account or signed-out state |
| POST | `/oauth/:provider/start` | Provider authorization URL and state cookie (`github`, `google`) |
| POST | `/oauth/:provider/link` | Same, for adding this provider to the signed-in account |
| GET | `/oauth/:provider/callback` | Consume state, exchange code, set session, close popup (HTML) |
| DELETE | `/identities/:provider` | Unlink one sign-in method; never the last one |
| POST | `/logout` | Revoke this session and clear its cookie |
| GET | `/projects` | Only this owner's bounded project metadata |
| POST | `/projects` | Save `{name, snapshot}` as a new immutable private project |
| GET | `/projects/:id` | Download this owner's ready snapshot through Worker |
| DELETE | `/projects/:id` | Delete this owner's R2 object, then metadata |
| DELETE | `/account` | Delete this owner's objects, metadata, account and sessions |

`/status` answers `{enabled, providers, account, limits}`, where `account` is
`null` or `{provider, name, deleting, identities: [{provider, name}]}`. Callback pages are fixed Korean text with
a nonce CSP; their status code and a `data-result` code (`ok`, `linked`, `identity_in_use`, `oauth_denied`,
`invalid_oauth_state`, `identity_unavailable`, `provider_unavailable`,
`cloud_unavailable`) never echo request or provider text.

- At most **10 projects and 100,000,000 bytes per account** (migration 0007). Pending saves count.
- **Share links** (migrations 0008 and 0009): `PUT /api/cloud/handle {handle}` sets the account's public
  name (3 to 30 of `a-z0-9-`, no leading or trailing `-`, unique, reserved words refused);
  changing it moves every link, and the old handle is retired: `cloud_retired_handles` keeps
  every handle given up by a rename or an account deletion, and no other account can take it,
  so a link already handed out can never be re-pointed (the account that gave it up may take
  it back). `PUT /api/cloud/projects/:id/share {slug?}` shares one ready
  project (slug 1 to 60 of the same characters, unique per owner, 10 random characters when
  absent); `DELETE` on the same path stops it. `GET /api/share/:handle/:slug` is public and
  read-only: it serves the snapshot only while the share, the ready project and a
  non-deleting account all exist, with `Cache-Control: no-store` and `X-Robots-Tag: noindex`, at most 300 opens a minute per
  network (IPv6 /64) and link (`SHARE_LIMIT` rate-limit binding; 429 beyond that). The app adds a robots `noindex`
  meta tag while a share page is open.
  Project and account deletion remove the share rows first. Share writes count toward the
  daily write budget. The Worker's assets use single-page-application fallback so
  `/<handle>/<slug>` loads the app shell.
- A snapshot is at most **12 MiB**, matching the shared session contract. Thus
  seven full-size snapshots fit in the 100 MB account cap; smaller ones fill all ten slots.
- Names are limited to 100 characters. No overwrite route: delete an old
  project and save a new one. The dialog confirms destructive actions.
- At most **30 save reservations per provider identity per UTC day**. Each
  save is charged to every identity linked to the account, and a newly linked
  identity starts the day at the account's highest count, so linking, unlinking or
  re-creating does not reset the day's budget.
  Failed/ambiguous saves and quota rejections consume attempts. Deleting a
  project does not reset attempts, nor does deleting and recreating an account.
  A separate anti-abuse row stores only a SHA-256 digest of the day, provider
  and subject, the day, and the counter. Account deletion retains this minimal
  counter for the current day, not the display name or project metadata.
  Expired counters are purged on the next sign-in start or save; absent
  traffic, physically removing expired rows requires operator maintenance.
  This is not a global billing cap.
- OAuth states expire in **5 minutes**, are one-use, browser-cookie-bound,
  provider-bound, stored hashed, and limited to 1,000 outstanding flows globally
  and 30 per client (a classroom behind one NAT address shares that budget). The client key is a keyed hash of the IPv4 address or IPv6 /64
  under `NETVIEW_CLIENT_SALT`; without that secret, sign-in fails closed.
  PKCE binds the exchange. Session tokens are opaque random 256-bit values
  stored only as SHA-256 hashes, valid for **1 hour**, with at most 5 sessions
  per account.
- Cookies are host-only `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`, and
  `Path=/`. Lax permits the provider's top-level callback navigation. Writes
  still require exact-origin checks.

Saving transmits the snapshot to the operator's private Cloudflare storage.
This is not end-to-end encryption, and the operator can read saved data.
The provider receives the OAuth request, not graph data. Account deletion does
not delete the user's GitHub or Google account or revoke the app's
authorization there; the user can remove it in the provider's settings.

## Failure And Recovery Contract

R2 and D1 cannot commit one distributed transaction. This module deliberately
favors bounded, recoverable reservations over optimistic rollback:

- D1 reserves project bytes and count **before** R2 upload, under an atomic
  account mutation lock. Ready metadata is committed only after upload.
- A failed upload/metadata commit retains its reservation. It can appear as an
  incomplete save. Refresh before retrying; an ambiguous response may already
  have saved successfully. Delete an incomplete project to reclaim its quota.
  When the R2 put itself throws or times out, the Worker also deletes that key
  at once (best effort; the row stays `pending`, so this never breaks a ready
  project).
- Deleting one project removes its share and drops the row back to `pending`
  in one D1 batch, then deletes the R2 object, then the row. If the last step
  fails, the project shows as incomplete (not loadable or shareable) and the
  delete can be retried; it never stays `ready` with no object behind it.
- Account deletion first marks the account deleting. Reads and saves then fail
  closed. All project rows and sessions are retained until **every** R2 delete
  succeeds; the final metadata/session/account removal uses one D1 batch.
  Partial failure displays a retry button. Already-deleted R2 objects can be
  deleted again safely. Besides the keys of known rows, it lists the owner's own
  `private/<owner>/` prefix, so an object from an ambiguous put that landed
  late is removed too; another owner's objects are never listed or deleted.
- A mutation lock records when it was taken (`<unix seconds>:<uuid>` in the
  `mutation` column) and is taken over after `LOCK_SECONDS` (15 minutes). A
  locked step is a few D1 queries and at most one 12 MB R2 put, so the bound is
  far beyond any live request, while a Worker that died mid-save, or a final
  unlock that failed, no longer blocks the account for good. A lock written
  before this change (no time part) is stamped with the current time on the
  first blocked attempt and expires 15 minutes later. A save whose row was
  removed while it ran (account deleted after a takeover) deletes its own object.

An operator can still clear one account's lock early with
`UPDATE cloud_accounts SET mutation = NULL WHERE owner = ?`, but only after
establishing that the original invocation has ended; then use the normal
authenticated delete or account-delete flow. Never bulk-delete the bucket,
remove reservations first, or use recovery to bypass ownership checks. The
module provides no public/admin recovery endpoint.

The 3-project/byte limits are per account, not per deployment. There is no
global storage/billing cap, allowlist, or scheduler. Disabling the feature does
not purge retained private objects. The operator must separately decide
deployment-level abuse controls, monitoring and backup retention, and keep
cloud disabled until that is settled.

## Offline Verification

With the repository's installed dependencies and Node 24:

```sh
netless node --test cloud/tests/*.test.mjs
```

The tests use in-memory SQLite (loaded from `schema.sql`) as a D1 adapter, an
in-memory R2 fake, and fixed GitHub and Google OAuth fixtures with intercepted
fetch. No external requests, credentials, Cloudflare changes, provider-app
creation, or deployment are performed. They cover the disabled default and the
committed config, per-provider availability, start/callback for both providers,
state mismatch and cross-provider state, PKCE verifier binding, provider errors,
token/identity failures, identity keying and display-name bounds, private
ownership/deletion, quota reservations, concurrent mutations, write limits,
partial R2/D1 failures, account-delete retry and request bounds, linking a
second provider (session binding, identities held elsewhere, one per provider),
unlinking (never the last) and the per-identity write budget.
`tests/worker.test.mjs` checks that migration 0005 applies on top of the live
database's 0002 to 0004 state without touching its rows, and that 0006 then keeps
every account, identity, session, project and counter row, passes the foreign-key
check and leaves the same cloud objects as `schema.sql`.
None of this establishes live Worker/provider acceptance or visual browser QA.
