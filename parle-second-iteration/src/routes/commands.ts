import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { runVehicleCommandForUser } from "../services/vehicleCommandRunner.js";
import type { CommandName } from "../services/commandService.js";
import { ok, fail } from "../utils/http.js";

const ParamsSchema = z.object({ id: z.string().regex(/^\d+$/) });
const BodySchema = z.object({ requestId: z.string().uuid().optional() });

type CmdParams = { id: string };
type CmdBody = { requestId?: string };

async function handleCommand(
  req: FastifyRequest<{ Params: CmdParams; Body: CmdBody }>,
  reply: FastifyReply,
  command: CommandName,
) {
  const { id } = ParamsSchema.parse(req.params);
  const body = BodySchema.parse(req.body ?? {});

  const triggeredBy = req.triggeredBy!;
  const requestId = body.requestId ?? req.requestId ?? randomUUID();

  try {
    // Linked accounts use the caller’s own Tesla grant. The runner selects
    // the per-vehicle route and reserves each command before dispatch.
    const outcome = await runVehicleCommandForUser({
      triggeredBy,
      vehicleParamId: id,
      command,
      requestId,
      log: req.log,
    });
    return ok(reply, outcome);
  } catch (e) {
    return fail(reply, e);
  }
}

export async function commandsRoutes(app: FastifyInstance) {
  app.post("/vehicles/:id/wake", (req, reply) =>
    handleCommand(req as FastifyRequest<{ Params: CmdParams; Body: CmdBody }>, reply, "wake")
  );

  app.post("/vehicles/:id/unlock", (req, reply) =>
    handleCommand(req as FastifyRequest<{ Params: CmdParams; Body: CmdBody }>, reply, "unlock")
  );

  app.post("/vehicles/:id/enable-drive", (req, reply) =>
    handleCommand(req as FastifyRequest<{ Params: CmdParams; Body: CmdBody }>, reply, "enable-drive")
  );

  app.post("/vehicles/:id/lock", (req, reply) =>
    handleCommand(req as FastifyRequest<{ Params: CmdParams; Body: CmdBody }>, reply, "lock")
  );

  app.post("/vehicles/:id/ready", (req, reply) =>
    handleCommand(req as FastifyRequest<{ Params: CmdParams; Body: CmdBody }>, reply, "ready-vehicle")
  );
}
