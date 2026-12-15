import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

test("demo has no executable frontend or outbound integrations", async () => {
  const publicDir = new URL("../public/", import.meta.url);
  const html = await readFile(new URL("index.html", publicDir), "utf8");
  const css = await readFile(new URL("styles.css", publicDir), "utf8");
  assert.match(html, /Demo only/);
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /<script\b|<form\b|<iframe\b|\bon\w+\s*=|javascript:|https?:\/\//i);
  assert.doesNotMatch(css, /@import|https?:\/\//i);
  const assets = await readdir(new URL("assets/", publicDir));
  for (const asset of assets) assert.match(asset, /\.(png|svg)$/i);
  assert.deepEqual((await readdir(publicDir)).sort(), ["assets", "index.html", "styles.css"]);
});
