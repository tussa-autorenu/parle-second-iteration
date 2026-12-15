import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createDemo, setConnection, toggleVehicle, publishFleet, runDemoCommand, createCode, redeemCode, revokeAccess, bookRide, endRide } from "../public/demo-model.js";

test("static demo blocks external connections, forms, credential collection and backend integrations", async () => {
  const dir=new URL("../public/",import.meta.url);
  const html=await readFile(new URL("index.html",dir),"utf8");
  const js=await readFile(new URL("demo-app.js",dir),"utf8");
  const model=await readFile(new URL("demo-model.js",dir),"utf8");
  const css=await readFile(new URL("styles.css",dir),"utf8");
  assert.match(html,/connect-src 'none'/);
  assert.match(html,/form-action 'none'/);
  assert.doesNotMatch(html+js+model+css, /https?:\/\/|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|\bEventSource\b|<form\b|type="password"|localStorage|sessionStorage|document\.cookie|SUPABASE|PARLE_API_KEY/i);
  assert.deepEqual((await readdir(dir)).sort(), ["assets","demo-app.js","demo-model.js","index.html","styles.css"]);
  const config=JSON.parse(await readFile(new URL("../vercel.json",import.meta.url),"utf8"));
  assert.match(config.headers[0].headers.find(h=>h.key==="Content-Security-Policy").value,/connect-src 'none'/);
});
test("fictional operations update only session state", () => {
  const s=createDemo();
  assert.equal(s.vehicles.length,3);
  const v=runDemoCommand(s,"DEMO-02","unlock");
  assert.equal(v.online,true);assert.equal(v.locked,false);
  runDemoCommand(s,"DEMO-02","ready");assert.equal(v.ready,true);
  runDemoCommand(s,"DEMO-02","lock");assert.equal(v.locked,true);assert.equal(v.ready,false);
  toggleVehicle(s,"DEMO-03");publishFleet(s);assert.equal(s.published.length,3);
  const code=createCode(s,"DEMO-03",60);assert.match(code,/^DEMO-/);
  assert.throws(()=>redeemCode(s,"real code"));
  redeemCode(s,code);assert.equal(s.grants.length,1);
  assert.throws(()=>redeemCode(s,code));
  revokeAccess(s,"DEMO-03");assert.equal(s.grants.length,0);
  bookRide(s,"DEMO-03",30);assert.equal(s.booking.id,"DEMO-03");endRide(s);assert.equal(s.booking,null);
  setConnection(s,false);assert.throws(()=>runDemoCommand(s,"DEMO-01","unlock"));
  assert.equal(createDemo().vehicles[1].locked,true);
});
