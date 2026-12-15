# Parle — archived demonstration

This repository is a **non-operational product demonstration**. It no longer contains an active vehicle-control integration, live account linking, rental or share-code implementation, user authentication, database access, or real customer data in the current source tree.

- `fleet-web-app/` — static, script-free dashboard preview using fictional sample vehicles and local artwork. No credentials, network integrations, collection of user information, or working vehicle controls.
- `parle-second-iteration/` — retirement stub for the former API. Every request returns HTTP 410 Gone except the health check, which identifies the service as demo-only and disabled. It cannot run vehicle commands or issue OAuth redirects.

## Run locally

Open `fleet-web-app/public/index.html` in a browser to view the preview. The static dashboard can also be built with `npm run build` from `fleet-web-app/`; the output is `dist/`.

From `parle-second-iteration/`, run `npm test` to verify the retirement stub or `npm start` to start it. No Tesla or Supabase credentials are required or accepted.

## Security and operational retirement

The retired source tree is not suitable for live vehicle operations. Previous commits, published mobile builds, existing browser bundles, and separately deployed services may still contain or run the former implementation; replacing the repository does not revoke credentials or stop those deployments.

Operators must take the old API and any command proxy offline or deploy the retirement stub, remove old builds from distribution, revoke both old service API keys, and invalidate pending OAuth sessions and any unneeded Tesla grants. Do not re-enable the former API without a new security review.

The demo has no live functionality; all displayed example data is fictional.
