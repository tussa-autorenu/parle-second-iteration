# Retired API

This directory intentionally contains only a dependency-free retirement stub. It is not a Tesla integration or a user API. All requests return a fixed HTTP 410 response except GET/HEAD `/healthz`, which explicitly reports that the service is retired, demo-only and non-operational.

```sh
npm test
npm run build
npm start
```

No database, session, account, Tesla credential, or command integration remains. The service must not be used for vehicle operations.
