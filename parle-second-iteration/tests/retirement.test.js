import { test } from "node:test";
import assert from "node:assert/strict";
import { createRetiredApi } from "../src/server.js";

test("retirement stub blocks all legacy operation paths regardless of credentials", async () => {
  const server = createRetiredApi();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const health = await fetch(base + "/healthz");
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "retired", demoOnly: true, operational: false });

    const paths = [
      ["GET", "/vehicles"],
      ["GET", "/vehicles/demo-vehicle"],
      ["GET", "/vehicles/demo-vehicle/status"],
      ...["wake", "lock", "unlock", "enable-drive", "ready", "claim", "end-ride"]
        .map((operation) => ["POST", `/vehicles/demo-vehicle/${operation}`]),
      ["GET", "/logs/commands"],
      ["GET", "/auth/tesla/start"],
      ["GET", "/auth/tesla/callback"],
      ["GET", "/auth/tesla/status"],
      ["POST", "/auth/tesla/disconnect"],
      ["GET", "/share/code"],
      ["POST", "/share/code"],
      ["POST", "/share/redeem"],
      ["GET", "/share/access"],
      ["POST", "/share/revoke"],
      ["GET", "/debug/env"],
      ["GET", "/docs"],
      ["GET", "/.well-known/appspecific/com.tesla.3p.public-key.pem"],
      ["OPTIONS", "/vehicles"],
      ["GET", "/anything-else"],
    ];

    for (const [method, path] of paths) {
      for (const headers of [{}, {
        "x-parle-api-key": "fictional-key",
        "x-triggered-by": "fictional-identity",
        authorization: "Bearer fictional-token",
      }]) {
        const response = await fetch(base + path, { method, headers, redirect: "manual" });
        assert.equal(response.status, 410, `${method} ${path}`);
        assert.equal(response.headers.get("location"), null);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.deepEqual(await response.json(), {
          error: "service_retired",
          message: "This service is no longer operational.",
        });
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
