import { createServer } from "node:http";

// The diagnostic listener never imports or exposes Tesla routes, DB, or auth.
// Only process liveness is healthy; no operational readiness is asserted.
export function createConfigurationServer(frontendOrigin?: string) {
  return createServer((req, res) => {
    const health = (req.method === "GET" || req.method === "HEAD") && req.url?.split("?")[0] === "/healthz";
    const trusted = !!frontendOrigin && req.headers.origin === frontendOrigin;
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Content-Type","application/json; charset=utf-8");
    res.setHeader("X-Content-Type-Options","nosniff");
    if (trusted) {
      res.setHeader("Access-Control-Allow-Origin",frontendOrigin!);
      res.setHeader("Access-Control-Allow-Methods","GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type");
      res.setHeader("Vary","Origin");
    }
    if (req.method === "OPTIONS" && trusted) {res.writeHead(204);res.end();return;}
    const data = health
      ? {ok:true,data:{status:"configuration_required",operational:false}}
      : {ok:false,error:{reason:"config_error",message:"The Parle backend is online but requires AWS runtime configuration. Check Application logs."}};
    res.writeHead(health ? 200 : 503);
    res.end(req.method === "HEAD" ? undefined : JSON.stringify(data));
  });
}
