import fp from "fastify-plugin";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { config } from "../config/env.js";
import { ApiError } from "../utils/errors.js";
import { extractBearerToken, verifySupabaseAccessToken } from "../services/supabaseAuth.js";

declare module "fastify" {
  interface FastifyRequest {
    triggeredBy?: string;
    sessionId?: string;
    verifiedEmail?: string | null;
    requestId?: string;
  }
}
const publicGet = new Set(["/healthz", "/auth/tesla/callback", "/.well-known/appspecific/com.tesla.3p.public-key.pem"]);
function isPublic(req: FastifyRequest) {
  const pathname = (req.raw.url ?? req.url).split("?")[0];
  return (req.method === "GET" || req.method === "HEAD") && publicGet.has(pathname);
}
export const authPlugin: FastifyPluginAsync = fp(async (app) => {
  app.addHook("onRequest", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    req.requestId = randomUUID();
    if (isPublic(req)) return;
    const { userId, sessionId, email } = await verifySupabaseAccessToken(extractBearerToken(req.headers.authorization));
    if (config.allowedUsers.size > 0 && !config.allowedUsers.has(userId)) {
      throw new ApiError(403, "access_denied", "This user is not authorized for the isolated vehicle test.");
    }
    req.triggeredBy = userId;
    req.sessionId = sessionId;
    req.verifiedEmail = email;
  });
});
