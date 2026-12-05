# Optional Private Cloud

This module is disabled by default. Nothing here provisions resources, changes
the existing Worker configuration, accesses credentials, or deploys anything.
The host application can continue to run without accounts or cloud storage.

## Integration Contract

The application integrates the following routes and component in
`worker.js` and `src/App.jsx`. The hosted anonymous build excludes the
cloud account UI. Build with `VITE_PRIVATE_PROJECTS=true npm run build`
only after configuring a separate private deployment.

```js
import {handleCloud} from './cloud/worker.js';

// Before the host Worker's generic /api/* 404, never forward to a remote host:
if (path === '/api/cloud' || path.startsWith('/api/cloud/')) {
  return handleCloud(request, env);
}
```

```jsx
import CloudMenu from '../cloud/CloudMenu.jsx';

// Render only when the optional cloud integration is enabled by the parent.
<CloudMenu
  getSnapshot={() => ({graph, view})}
  onRestore={({graph, view}) => restoreSession(graph, view)}
/>
```

`getSnapshot` must return the shared `src/session.js` graph/view contract, not
the force renderer's mutable graph objects. `onRestore` must atomically replace
the graph and view using the same restore path as local sessions. It is called
only after `parseSession` has validated and rebuilt the downloaded data.
`stringifySession(graph, view)` validates uploads. No `session.js` changes or
duplicate validator are needed. The shared module is browser-only; the Worker
stores bounded opaque JSON and never renders or executes it.

The menu uses its own native modal dialog and a separate GitHub sign-in popup.
The opener accepts only messages from that exact window and its own origin,
then refetches session state; it never accepts account data from a message.
Popup blocking is reported. If opener isolation or a closed popup prevents the
notification, the user can press Refresh after sign-in. A configured host using
COOP must account for the popup flow (`same-origin-allow-popups` where suitable);
do not weaken unrelated application isolation without review.

## Required Deployment Prerequisites

All of these are required before enabling the feature. They are intentionally
not supplied or created by this work:

1. A native Cloudflare Worker serving the app over one canonical HTTPS origin,
   with `/api/cloud/*` routed to the subrouter before static assets. Static-only
   hosting does not support accounts. Do not route these APIs through a public
   cache, another app, or a Vercel function.
2. A **dedicated GitHub OAuth App** for this feature, with its homepage at the
   canonical app origin and its authorization callback exactly
   `https://YOUR-HOST/api/cloud/oauth/callback`. Do not reuse the previous
   application's OAuth client or secrets. GitHub must support S256 PKCE and
   return a Bearer token with no granted scopes for this dedicated app. A token
   that reports any scope, an invalid identity, a redirect, or an invalid state
   fails closed; there is no less-protected fallback. No repo/email scope is
   requested. Only the public GitHub numeric ID and login are used.
3. A **new dedicated D1 database**, bound as `CLOUD_DB`, with
   `cloud/migrations/0001_private_cloud.sql` applied before enablement. Do not
   apply it to the existing inference `DB` or any previous application's DB.
   D1 must support transactional `batch`, foreign keys, STRICT tables, triggers,
   and `INSERT`/`UPDATE`/`DELETE ... RETURNING`. The migration is idempotent for
   a fresh module installation; it is not a migration from any other app.
4. A **dedicated private R2 bucket**, bound as `CLOUD_BUCKET`, with public
   `r2.dev` access disabled, no public custom domain, and no public bucket
   exposure through another Worker. Restrict other writers to this module;
   do not configure lifecycle rules that delete live objects. There are no
   object URLs, presigned links, share tokens, or public retrieval routes.
5. Explicit Worker variables `CLOUD_ENABLED="true"`, `CLOUD_ORIGIN` (exact
   HTTPS origin without a trailing slash/path), and `CLOUD_GITHUB_CLIENT_ID`.
   Provision `CLOUD_GITHUB_CLIENT_SECRET` as a Worker **secret**, not source,
   frontend variables, a committed file, or an asset. The DB and bucket names
   and IDs are deployment-specific and belong in parent-owned configuration.
6. Separate preview/test bindings and OAuth app configuration if previews are
   enabled; otherwise leave cloud disabled there. Do not share production
   cookies or storage with previews. Existing inference credentials/bindings
   are unrelated and must remain unchanged.

Missing configuration makes `/status` return `{enabled:false}` and other
cloud operations return 503. Missing migration or broken bindings returns 503,
not an anonymous/public storage mode. There is no OAuth provider or database
fallback. Secret/binding checks cannot prove a bucket is private: the operator
must verify its access settings before enabling the feature.

No live OAuth or Cloudflare acceptance test has been performed. The parent must
verify the actual dedicated provider app, PKCE behavior, cookie/popup behavior,
R2 privacy, and D1 bindings before enabling or shipping this optional feature.

## API And Limits

All endpoints are same-origin and `Cache-Control: no-store, private`. Mutations
require an exact `Origin` header; reads reject foreign Origin/Fetch-Site headers.
There is no CORS opt-in. Owner IDs and storage keys never come from the client.

| Method | Path under `/api/cloud` | Result |
| --- | --- | --- |
| GET | `/status` | Enabled state and current login, or signed-out state |
| POST | `/oauth/start` | Dedicated GitHub authorization URL and state cookie |
| GET | `/oauth/callback` | Consume state, exchange code, set session, close popup |
| POST | `/logout` | Revoke this session and clear its cookie |
| GET | `/projects` | Only this owner's bounded project metadata |
| POST | `/projects` | Save `{name, snapshot}` as a new immutable private project |
| GET | `/projects/:id` | Download this owner's ready snapshot through Worker |
| DELETE | `/projects/:id` | Delete this owner's R2 object, then metadata |
| DELETE | `/account` | Delete this owner's objects, metadata, account and sessions |

- At most **3 projects and 50,000,000 bytes per account**. Pending saves count.
- A snapshot is at most **12 MiB**, matching the shared session contract. Thus
  three currently supported snapshots may total less than the account cap.
- Names are limited to 100 characters. No overwrite route: delete an old
  project and save a new one. The dialog confirms destructive actions.
- At most **30 save reservations per GitHub identity per UTC day**. Failed/ambiguous
  saves and quota rejections consume attempts. Deleting a project does not
  reset attempts, nor does deleting and recreating an account. A separate
  anti-abuse row stores only a SHA-256 digest of the day and numeric identity,
  the day, and the counter. Account deletion retains this minimal counter for
  the current day, not the login or project metadata. Expired counters are
  purged on the next sign-in start or save; absent traffic, physically removing
  expired rows requires operator maintenance. This is not a global billing cap.
- OAuth states expire in **5 minutes**, are one-use, browser-cookie-bound,
  stored hashed, and limited to 100 outstanding flows globally. PKCE binds the
  exchange. Session tokens are opaque random 256-bit values stored only as
  SHA-256 hashes, valid for **1 hour**, with at most 5 sessions per account.
- Cookies are host-only `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`, and
  `Path=/`. Lax permits GitHub's top-level callback navigation. Writes still
  require exact-origin checks. No persistent provider access token is stored;
  the temporary token exists only during the callback request.

Saving transmits the snapshot to the operator's private Cloudflare storage.
This is not end-to-end encryption, and the operator can read saved data.
GitHub receives the OAuth request, not graph data. Account deletion does not
delete the user's GitHub account or revoke GitHub's OAuth App authorization;
the user can remove that authorization in GitHub settings separately.

## Failure And Recovery Contract

R2 and D1 cannot commit one distributed transaction. This module deliberately
favors bounded, recoverable reservations over optimistic rollback:

- D1 reserves project bytes and count **before** R2 upload, under an atomic
  account mutation lock. Ready metadata is committed only after upload.
- A failed upload/metadata commit retains its reservation. It can appear as an
  incomplete save. Refresh before retrying; an ambiguous response may already
  have saved successfully. Delete an incomplete project to reclaim its quota.
- A project is removed from D1 only after R2 deletion succeeds. Failed deletion
  remains retryable and does not free quota prematurely.
- Account deletion first marks the account deleting. Reads and saves then fail
  closed. All project rows and sessions are retained until **every** R2 delete
  succeeds; the final metadata/session/account removal uses one D1 batch.
  Partial failure displays Retry account deletion. Already-deleted R2 objects
  can be deleted again safely; another owner's objects are never listed/deleted.
- A mutation lock has **no automatic expiry**. If the Worker is terminated
  mid-mutation, or lock release fails, writes/deletion remain blocked rather
  than risking a late R2 put after account deletion. Reads of ready projects
  may still work. This can require operator intervention; do not represent it
  as self-healing or silently unlock it on a retry.

For an interrupted lock, an authorized operator must first disable cloud
mutations and establish that the original invocation and any R2 operations
have ended. Inspect that specific account's D1 project rows and private object
keys, retain ambiguous reservations, reconcile any incomplete objects, then
clear only its mutation lock. Re-enable and use the normal authenticated delete
or account-delete flow. Never blindly expire locks, bulk-delete the bucket,
remove reservations first, or use recovery to bypass ownership checks.
The module provides no public/admin recovery endpoint. Deployment operators
must own this runbook before enabling the feature.

The 3-project/byte limits are per account, not per deployment. There is no
global storage/billing cap, allowlist, or scheduler. Disabling the feature does
not purge retained private objects. The parent/operator must separately decide
deployment-level abuse controls, monitoring, backup retention, and whether the
manual interrupted-lock recovery requirement is acceptable. If not, keep
cloud disabled; stronger automatic recovery requires a reviewed coordinator
design, not expiring this lock.

## Offline Verification

With the repository's installed dependencies and Node 24:

```sh
netless node --test cloud/tests/*.test.mjs
```

The tests use in-memory SQLite as a D1 adapter, an in-memory R2 fake, and fixed
OAuth fixtures with intercepted fetch. No external requests, credentials,
Cloudflare/Vercel changes, provider-app creation, or deployment are performed.
Tests cover private ownership/deletion, state replay/expiry/PKCE, secure cookies,
quota reservations, concurrent mutations, write limits, partial R2/D1 failures,
account-delete retry, request bounds, and shared snapshot validation on download.
They do not establish live Worker/provider acceptance or visual browser QA.
