import type { FastifyReply } from "fastify";
import { ZodError } from "zod";
import { ApiError } from "./errors.js";

export function ok(reply: FastifyReply, data: unknown, statusCode = 200) {
  return reply.code(statusCode).send({ ok: true, data });
}

export function fail(reply: FastifyReply, err: unknown) {
  // Known, expected failures — return the structured envelope the clients parse.
  if (err instanceof ApiError) {
    // Log only app-defined reasons and the numeric Tesla status; never upstream
    // response bodies, driver records, VINs, identities, or authorization headers.
    if (err.reason === "owner_verification_failed" || err.reason === "access_denied") {
      const teslaStatus = err.details?.teslaStatus;
      reply.log.warn({ reason: err.reason, teslaStatus: typeof teslaStatus === "number" ? teslaStatus : undefined },
        "Vehicle authorization denied");
    }
    if (["command_pending","command_storage_unavailable","command_denied","command_rejected"].includes(err.reason) || err.details?.stage === "status") {
      const teslaStatus=err.details?.teslaStatus, databaseCode=err.details?.databaseCode, stage=err.details?.stage, via=err.details?.via, upstreamReason=err.details?.upstreamReason;
      reply.log.warn({
        reason:err.reason,
        teslaStatus:typeof teslaStatus==="number"?teslaStatus:undefined,
        databaseCode:typeof databaseCode==="string"&&/^P\d{4}$/.test(databaseCode)?databaseCode:undefined,
        via:via==="direct_fleet_rest"||via==="command_protocol_proxy"?via:undefined,
        upstreamReason:typeof upstreamReason==="string"&&/^[a-z_]{1,64}$/.test(upstreamReason)?upstreamReason:undefined,
        confirmation:["missing_result","contradictory_result","unclassified_false"].includes(String(err.details?.confirmation))?err.details?.confirmation:undefined,
        confirmedSteps:Array.isArray(err.details?.confirmedSteps)?err.details.confirmedSteps.filter(step=>["wake","lock","unlock","enable-drive"].includes(step)):undefined,
        stage:typeof stage==="string"&&["wake","status","lock","unlock","enable-drive"].includes(stage)?stage:undefined,
      },"Vehicle command did not complete");
    }
    return reply.code(err.statusCode).send({
      ok: false,
      error: { reason: err.reason, message: err.reason === "command_rejected" ? err.message : err.reason.startsWith("tesla_") || err.reason === "generic_tesla_upstream_error" ? "Tesla request failed. Check connection and vehicle state." : err.message, details: null }
    });
  }

  // Fastify rate-limit errors must remain 429, not a misleading internal error.
  if (err && typeof err === "object" && "statusCode" in err && err.statusCode === 429) {
    return reply.code(429).send({ok:false,error:{reason:"rate_limited",message:"Too many requests. Try again in a minute.",details:null}});
  }

  // Request validation (zod) → clean 400 instead of a leaked 500.
  if (err instanceof ZodError) {
    return reply.code(400).send({
      ok: false,
      error: {
        reason: "bad_request",
        message: "Invalid request. Please check the fields and try again.",
        details: err.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
    });
  }

  // Anything else is unexpected. Log server-side for diagnostics, but never
  // leak internal details (DB hosts, stack traces, tokens) to the caller.
  reply.log.error("Unhandled backend error (details suppressed).");
  return reply.code(500).send({
    ok: false,
    error: { reason: "unknown", message: "Internal error", details: null }
  });
}
