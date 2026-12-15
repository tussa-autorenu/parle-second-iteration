# Parle fleet dashboard — interactive offline simulation

This is a browser-only product demo using fictional vehicles and in-memory state. The familiar dashboard, vehicle controls, fleet selection, temporary access, and sample ride booking can be explored without creating an account. Reloading resets the workspace.

Run the build with `npm run build` or test with `npm test`. For a local preview, serve the `dist/` directory with any static HTTP server. No credentials, live integrations, database, APIs or real customer information are used. The browser's Content Security Policy also blocks network connections. The retired backend remains separate and non-operational.

For Vercel: use the `fleet-web-app` directory as the project root, Other as the framework, `npm run build` as the build command and `dist` as the output directory. No environment variables are needed.
