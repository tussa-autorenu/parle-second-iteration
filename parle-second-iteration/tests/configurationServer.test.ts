import {expect,it} from "vitest";
import {createConfigurationServer} from "../src/configurationServer.js";
import {once} from "node:events";
it("listens even while unconfigured and never exposes vehicle operations",async()=>{
 const server=createConfigurationServer("https://test.example.com");
 server.listen(0,"127.0.0.1");
 await once(server,"listening");
 try {
  const address=server.address();
  if (!address || typeof address==="string") throw Error("No address");
  const base="http://127.0.0.1:"+address.port;
  const health=await fetch(base+"/healthz");
  expect(health.status).toBe(200);
  expect(await health.json()).toEqual({ok:true,data:{status:"configuration_required",operational:false}});
  for (const path of ["/auth/tesla/start","/vehicles/123/unlock","/logs/commands"]) {
   const r=await fetch(base+path,{method:"POST",headers:{Origin:"https://test.example.com",Authorization:"Bearer anything"}});
   expect(r.status).toBe(503);
   expect(r.headers.get("access-control-allow-origin")).toBe("https://test.example.com");
  }
 } finally { server.close(); }
});
