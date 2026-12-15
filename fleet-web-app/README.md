# Parle isolated Tesla test dashboard

Owner-only test version of the original fleet dashboard. Uses the verified Supabase user session for each backend call. Only vehicles returned by the owner's linked Tesla account and explicitly approved by the backend can be displayed or controlled. Guest access, rentals, sharing, and public fleet publishing remain disabled.

Deploy the existing Vercel project from the restored `fleet-web-app` branch, root directory `fleet-web-app`, Next.js framework. Build `npm ci && npm run build`. Set:

- `NEXT_PUBLIC_API_BASE_URL`: secured existing App Runner service HTTPS origin
- `NEXT_PUBLIC_SUPABASE_URL`: existing Supabase Auth project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: that project's publishable/anon key, not a service-role key

The browser does not need any custom backend shared API key, Tesla client secret, Tesla token, database password or private signing key. Do not restore these to frontend env vars. Restrict access to invited owner test users and use the exact web origin as the backend's FRONTEND_URL. See ../parle-second-iteration/README.md for full deployment gates.

Use Connect Tesla after signing in. The consent flow returns to the same verified session and performs completion via an authenticated request. Commands are real; confirm with the owner present and car parked safely. Disconnect and revoke the Tesla grant when finished.

For Vercel, select the Next.js framework, use `fleet-web-app` as the root directory, and deploy the current `fleet-web-app` branch rather than redeploying a retired static-demo commit.
