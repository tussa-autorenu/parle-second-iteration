# Parle isolated Tesla test backend

**Secured test candidate. Never reactivate the prior API with its insecure authentication.** This branch restores live Tesla connectivity and owner-issued, temporary guest access. Shared API key authentication, client-supplied identity headers, public rentals and public fleet publishing remain disabled. The mobile branch remains retired.

## Deployment gates

1. Disable/remove any old App Runner deployment and revoke the old Parle keys, old Tesla grants and any exposed signing/DB credentials. Never copy them into the test frontend.
2. Use the existing PostgreSQL host if it is private and TLS enabled; create an isolated test database or schema there, with a distinct least-privilege runtime role named `parle_test_runtime` (create before migrations; SELECT/INSERT/UPDATE/DELETE on test tables; no DDL). Grant that role schema USAGE and database CONNECT; the migration creates the table grants and RLS policies. Use a separate migration role. Do not expose this DB through a public Data API. The migrations also deny the public, anon and authenticated roles. Do not import old account rows, commands, share grants or tokens. Reuse the existing Supabase Auth project, with appropriately controlled registration. The manual backend allowlists are optional; only a verified account and a current Tesla grant can access that account’s vehicles.
3. Create or rotate the Tesla developer app client secret. Register the exact callback URL with Tesla. Verify the app's domain registration, appropriate Fleet API region and scopes; pair the official virtual key for the approved vehicle if required. If using the Tesla command protocol HTTP proxy, run the official proxy with the matching private key on a restricted, TLS-verified service reachable only by the backend. Never expose the proxy to the internet. Verify that the served public key file matches the registered key; replace it if a signing key was rotated. No private key goes into Git or the browser.
4. Update the existing App Runner service to this secured branch (leave the old vulnerable deployment disabled), source directory `parle-second-iteration`, Node 22, manual deployments. Build: `npm ci --include=dev && npm run build`. Start: `npm start`. Port: 8080. Health check HTTP `/healthz`. Set runtime config below; store secrets in Secrets Manager. Configure network access to private Postgres and optional proxy. Use the actual service domain for the callback.
5. Before any live test, run `npm ci && npm test && npm run build`. Run `npx prisma migrate deploy` **with the migration role against the empty isolated test DB only**. Verify migration status and the pending-command partial unique index. Give the App Runner runtime role only the needed grants. Verify backend readiness (GET /healthz reports secure-test), test sign-in and unauthorized requests, then connect through the web test deployment. Never run migrations against the previous production DB.
6. With the owner present and the approved car parked safely, verify inventory and status first, then wake. Test lock/unlock only when the vehicle is unoccupied and safe. Test ready/enable-drive only with explicit owner authorization and the owner in control of the vehicle. No autonomous motion is implemented. At the end, disconnect and revoke the app grant/virtual key using Tesla's settings, then pause/delete the test service.

## App Runner configuration

| Name | Value |
|---|---|
| NODE_ENV | production |
| PORT | 8080 |
| DATABASE_URL | Private isolated PostgreSQL connection URL, TLS enabled; secret |
| SUPABASE_URL | Isolated test Auth project URL |
| SUPABASE_ANON_KEY | That project's publishable/anon key (not service_role) |
| FRONTEND_URL | Exact isolated web deployment URL (HTTPS, root page) |
| PARLE_TEST_ALLOWED_USER_IDS | Optional comma-separated UUIDs; omit to accept any verified Auth session |
| PARLE_TEST_ALLOWED_VINS | Optional comma-separated approved VINs; omit to rely on live Tesla account access |
| PARLE_FLEET_MANAGER_GRANTS | Optional server-only JSON array of owner-approved fleet managers and exact VINs (see below); defaults to [] |
| PARLE_TOKEN_ENCRYPTION_KEY | Optional dedicated secret: 32 random bytes, standard base64. If unset the already-rotated server-only 64-hex `PARLE_API_KEY` is used via HKDF. Keep the chosen key stable. |
| TESLA_CLIENT_ID | Tesla developer app client ID |
| TESLA_CLIENT_SECRET | Newly rotated Tesla client secret; secret |
| TESLA_BASE_URL | Official regional Fleet API base origin, e.g. https://fleet-api.prd.na.vn.cloud.tesla.com |
| TESLA_AUTH_URL | https://auth.tesla.com/oauth2/v3/authorize |
| TESLA_TOKEN_URL | https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token |
| TESLA_REDIRECT_URI | https://YOUR-APP-RUNNER-DOMAIN/auth/tesla/callback (must exactly match Tesla registration) |
| TESLA_COMMAND_PROXY_URL | Restricted HTTPS URL of the official command signing proxy, if required |

Neither `PARLE_API_KEY` nor `PARLE_EXTERNAL_API_KEY` authorizes an HTTP caller. The internal key may derive the encryption key only. Never set a global Tesla bearer token or Supabase service-role key for browser use. Supabase login bearer tokens are checked against the configured Auth service on every protected request. Tesla OAuth uses session-bound, one-use state and encrypted PKCE verifiers; Tesla tokens are encrypted with a separate server-only key. Direct vehicle commands, details and logs require a current match in the verified caller’s own Tesla inventory and a valid VIN. Tesla owners and Tesla-authorized additional drivers both use their own OAuth grants; Tesla decides whether the requested command is allowed. Logs are scoped to the verified user. The owner-only drivers endpoint verifies delegation authority for personal owners. Owner-approved fleet managers may instead use the explicitly provisioned fleet-manager grant for a particular VIN; it is not required for direct commands. Guest access uses separate, authenticated share routes and checks the issuer’s current connection and owner or fleet-manager delegation authority before dispatch.

### Approved fleet managers

A company fleet manager may not be the personal registered owner in Tesla's API. To authorize a fleet manager to issue temporary Parle access codes (including driving permissions), the vehicle owner or authorized company fleet administrator must explicitly approve the Parle account and specific VINs. Set the following server-only App Runner runtime variable and deploy with it:

```json
[{"userId":"00000000-0000-4000-8000-000000000001","vins":["YOUR-EXACT-17-CHAR-VIN"]}]
```

Replace the example user ID with the verified Supabase Auth UUID and the example VIN with each explicitly approved 17-character VIN. The setting is named `PARLE_FLEET_MANAGER_GRANTS`. Do not use wildcard VINs, email-based roles, browser settings, or self-assigned manager rights. A fleet manager must still use their own valid Tesla connection with current access to the exact vehicle. Guest codes remain bound to the manager's current Tesla account connection, intended verified guest, expiry and selected permissions; the manager's delegation grant is rechecked when the invite is redeemed and before each guest control. To revoke a manager's authorization, remove its VIN-specific grant, deploy the changed configuration, and cancel or revoke existing invites and access grants as appropriate. An expired or revoked manager Tesla connection cannot be used to control a vehicle.

### Temporary code sharing

In the web Access page, an owner or explicitly approved fleet manager selects an eligible vehicle, the intended guest's confirmed Parle account email, a duration, and whether to allow keyless driving. Send the new 20-character code privately; it is single-use, valid for 15 minutes, and cannot be retrieved after creation. The guest signs into the named account and redeems it without a Tesla connection. The grant expires at the owner-selected duration after redemption (up to one week). Status, wake, lock and unlock are available; enable-drive is allowed only with explicit owner consent. The owner can cancel an invite or revoke a grant; the guest can end access. Revocation and expiry deny new commands, but do not stop a car in motion or undo an already accepted Tesla authorization. Reconnecting the owner's Tesla account invalidates its prior grants. Legacy codes and grants are not accepted. Supabase email verification must remain enabled, and sharing tables must remain private using the existing migrations. No new DB schema or environment variables are required.

Commands reserve a database row before any upstream control operation, one pending command per vehicle. An ambiguous result leaves that row PENDING and blocks further controls. Do not blindly retry. A test administrator must physically verify the vehicle and inspect the recorded outcome before marking a pending row SUCCESS or FAIL; never clear an unresolved pending row just to bypass the gate.

Local build and mock tests do not prove Tesla pairing, actual OAuth consent, physical commands, DB migration execution, or infrastructure connectivity. Perform deployment validation separately.

Official references: https://developer.tesla.com/docs/fleet-api/authentication/third-party-tokens and https://developer.tesla.com/docs/fleet-api/virtual-keys/overview
