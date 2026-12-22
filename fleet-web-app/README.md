# Parle isolated Tesla test dashboard

Secured test version of the original fleet dashboard. Uses the verified Supabase user session for each backend call. Owners can issue single-use guest codes in Access, specifying the guest account, duration and whether keyless driving is permitted. Guests can redeem codes without linking Tesla, and owners can revoke access. Public rentals and fleet publishing remain disabled.

Deploy the existing Vercel project from the restored `fleet-web-app` branch, root directory `fleet-web-app`, Next.js framework. Build `npm ci && npm run build`. Set:

- `NEXT_PUBLIC_API_BASE_URL`: secured existing App Runner service HTTPS origin
- `NEXT_PUBLIC_SUPABASE_URL`: existing Supabase Auth project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: that project's publishable/anon key, not a service-role key

The browser does not need any custom backend shared API key, Tesla client secret, Tesla token, database password or private signing key. Do not restore these to frontend env vars. Use the exact web origin as the backend's FRONTEND_URL. Account creation is available again through Supabase email/password registration. In Supabase Auth, enable email signup and email confirmation and allow the deployed frontend root URL as a confirmation redirect. Creating a Parle account alone does not grant vehicle access; a current Tesla connection or a valid guest grant is required. See ../parle-second-iteration/README.md for full deployment gates.

Use Connect Tesla after signing in. The consent flow returns to the same verified session and performs completion via an authenticated request. Commands are real; confirm with the owner present and car parked safely. Disconnect and revoke the Tesla grant when finished.

For Vercel, select the Next.js framework, use `fleet-web-app` as the root directory, and deploy the current `fleet-web-app` branch rather than redeploying a retired static-demo commit.
