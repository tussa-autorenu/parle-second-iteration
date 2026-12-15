import { createConfigurationServer } from "./configurationServer.js";

// Validate configuration before importing any service that initializes external
// clients. An incomplete deployment remains locked, rather than crashing and
// causing App Runner to roll back to the old retirement stub.
let configured: typeof import("./config/env.js") | undefined;
try {
  configured = await import("./config/env.js");
  configured.validateTestDeployment();
} catch (error) {
  const message = error instanceof Error ? error.message : "Invalid runtime configuration.";
  // Error messages from env validation identify missing settings only.
  console.error("[Parle startup] " + message);
  configured = undefined;
}
if (!configured) {
  let frontendOrigin: string | undefined;
  try { frontendOrigin = new URL(process.env.FRONTEND_URL ?? process.env.WEB_APP_DEEP_LINK ?? "").origin; } catch { /* no CORS allowlist */ }
  const configuredPort = Number(process.env.PORT ?? "8080");
  const port = Number.isInteger(configuredPort) && configuredPort > 0 && configuredPort < 65536 ? configuredPort : 8080;
  createConfigurationServer(frontendOrigin).listen(port, "0.0.0.0", () => {
    console.error("[Parle startup] Configuration-required mode. Vehicle operations are disabled.");
  });
} else {
  const { buildApp } = await import("./app.js");
  const app = await buildApp();
  try {
    await app.listen({ port: configured.config.port, host: "0.0.0.0" });
    app.log.info("Parle API ready.");
  } catch {
    app.log.error("Failed to bind the Parle HTTP server.");
    process.exit(1);
  }
}
