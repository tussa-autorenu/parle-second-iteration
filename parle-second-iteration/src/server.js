import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

// Retirement endpoint only. No credentials, database, external clients,
// redirects, command execution, request-body handling, or user identity.
export function createRetiredApi() {
  return createServer((request, response) => {
    const health = (request.method === "GET" || request.method === "HEAD") &&
      request.url === "/healthz";
    const payload = health
      ? { status: "retired", demoOnly: true, operational: false }
      : { error: "service_retired", message: "This service is no longer operational." };

    response.writeHead(health ? 200 : 410, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
    });
    response.end(request.method === "HEAD" ? undefined : JSON.stringify(payload));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8080);
  createRetiredApi().listen(port, "0.0.0.0", () => {
    console.log("Parle retirement stub running; live functionality disabled.");
  });
}
