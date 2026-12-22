import type { FastifyBaseLogger } from "fastify";
import { randomUUID } from "node:crypto";
import { createTeslaClient, createTeslaProxyClient } from "../clients/teslaClient.js";
import { TeslaApi } from "../tesla/teslaApi.js";
import { authorizeLinkedVehicleAction } from "./testVehicleAuthorization.js";
import { runCommand, type CommandName } from "./commandService.js";

export async function runVehicleCommandForUser(params: {
  triggeredBy:string; vehicleParamId:string; command:CommandName; requestId?:string; log:FastifyBaseLogger;
}) {
  const { triggeredBy, vehicleParamId, command } = params;
  const requestId = params.requestId ?? randomUUID();
  const auth = await authorizeLinkedVehicleAction(triggeredBy, vehicleParamId);
  const token=auth.tokenResult.accessToken;
  const proxy=createTeslaProxyClient(token);
  const tesla=new TeslaApi(createTeslaClient(token),proxy,auth.vehicle.vin,token);
  // Restore the original per-vehicle routing: a configured proxy is not
  // a fleet-wide requirement. Unknown capability defaults to direct REST.
  tesla.commandMode=auth.dbVehicle.vcpRequired === true && proxy
    ? "command_protocol_proxy" : "direct_fleet_rest";
  const result=await runCommand({
    vehicleId: auth.dbVehicle.id, teslaVehicleId:auth.vehicle.id, triggeredBy, command, requestId, tesla,
  });
  return {...result,vehicleId:auth.vehicle.id,command,requestId,role:auth.role};
}
