import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getUserAccessToken, fetchUserVehicles } from "../services/teslaAccountService.js";
import { getAuthorizedVehicle } from "../services/testVehicleAuthorization.js";
import { isEligibleVehicle } from "../services/vehicleEligibility.js";
import { createTeslaClient } from "../clients/teslaClient.js";
import { TeslaApi } from "../tesla/teslaApi.js";
import { ApiError } from "../utils/errors.js";
import { ok } from "../utils/http.js";

const params=z.object({id:z.string().regex(/^\d+$/)});
export async function vehiclesRoutes(app:FastifyInstance) {
  app.get("/vehicles",async(req,reply)=>{
    const token=await getUserAccessToken(req.triggeredBy!);
    if(!token.ok) return ok(reply,[]);
    try {
      const vehicles=(await fetchUserVehicles(token.accessToken)).filter(isEligibleVehicle);
      return ok(reply,vehicles.map(v=>({id:v.id,teslaVehicleId:v.id,vin:v.vin,friendlyName:v.displayName,state:v.state})));
    } catch { throw new ApiError(502,"tesla_upstream_error","Tesla inventory verification failed."); }
  });
  app.get("/vehicles/:id",async(req,reply)=>{
    const {id}=params.parse(req.params);
    const {vehicle}=await getAuthorizedVehicle(req.triggeredBy!,id);
    return ok(reply,{id:vehicle.id,teslaVehicleId:vehicle.id,vin:vehicle.vin,friendlyName:vehicle.displayName,state:vehicle.state});
  });
  app.get("/vehicles/:id/status",async(req,reply)=>{
    const {id}=params.parse(req.params);
    const {vehicle,token}=await getAuthorizedVehicle(req.triggeredBy!,id);
    const tesla=new TeslaApi(createTeslaClient(token.accessToken),null,null,token.accessToken);
    const state=await tesla.getState(vehicle.id);
    // Restrict telemetry to the fields needed for testing controls; no location data.
    return ok(reply,{state:state.onlineStatus==="AWAKE"?"online":state.onlineStatus.toLowerCase(),batteryLevel:state.batteryPercent,
      isLocked:state.lockStatus==="LOCKED"?true:state.lockStatus==="UNLOCKED"?false:null,
      chargingState:state.chargingState,rangeKm:state.rangeKm,insideTemp:state.insideTemp,outsideTemp:state.outsideTemp,lastSeenAt:state.lastSeenAt});
  });
}
