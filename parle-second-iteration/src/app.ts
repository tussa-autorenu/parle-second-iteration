import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { config, validateTestDeployment } from "./config/env.js";
import { authPlugin } from "./middleware/auth.js";
import { vehiclesRoutes } from "./routes/vehicles.js";
import { commandsRoutes } from "./routes/commands.js";
import { shareRoutes } from "./routes/share.js";
import { logsRoutes } from "./routes/logs.js";
import { teslaAuthRoutes } from "./routes/teslaAuth.js";
import { fail, ok } from "./utils/http.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export async function buildApp() {
  validateTestDeployment();
  const app = Fastify({
    // Don't trust arbitrary forwarded IP headers or log OAuth query strings.
    trustProxy: false,
    disableRequestLogging: true,
    logger: { level: config.logLevel, redact: ["req.headers.authorization", "req.headers.cookie", "headers.authorization", "accessToken", "refreshToken", "client_secret"] },
  });
  app.setErrorHandler((err,_req,reply) => fail(reply,err));
  await app.register(helmet, { referrerPolicy: { policy: "no-referrer" } });
  await app.register(cors, {
    origin: config.frontendUrl ? new URL(config.frontendUrl).origin : false,
    credentials: false,
    methods: ["GET","POST","OPTIONS"],
    allowedHeaders: ["Authorization","Content-Type"],
  });
  await app.register(rateLimit, { max: 120, timeWindow: "1 minute" });
  await app.register(authPlugin);
  await app.register(fastifyStatic, {
    root:path.join(__dirname,"..","public",".well-known","appspecific"),
    prefix:"/.well-known/appspecific/", decorateReply:false, list:false,
  });
  app.get("/healthz", async (_req,reply)=>ok(reply,{status:"secure-test",ownerOnly:false,temporarySharing:true}));
  await app.register(teslaAuthRoutes);
  await app.register(vehiclesRoutes);
  await app.register(commandsRoutes);
  await app.register(logsRoutes);
  await app.register(shareRoutes);
  // Public rental claims and other historical feature paths remain disabled.
  return app;
}
