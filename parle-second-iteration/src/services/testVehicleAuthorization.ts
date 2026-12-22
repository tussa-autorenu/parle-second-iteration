import axios from "axios";
import { config } from "../config/env.js";
import { ApiError } from "../utils/errors.js";
import { fetchUserVehicles, getUserAccessToken, type TeslaVehicleSummary } from "./teslaAccountService.js";
import { prisma } from "../db/prisma.js";

import { isEligibleVehicle } from "./vehicleEligibility.js";
export async function getAuthorizedVehicle(userId:string,id:string) {
  // Never authorize using a locally claimed fleet row or merely having a linked account.
  if(config.allowedUsers.size > 0 && !config.allowedUsers.has(userId)) throw new ApiError(403,"access_denied","Not an approved tester.");
  const token=await getUserAccessToken(userId);
  if(!token.ok) throw new ApiError(401,"tesla_auth_error","Link your Tesla account again.");
  let inventory:TeslaVehicleSummary[];
  try { inventory=await fetchUserVehicles(token.accessToken); }
  catch { throw new ApiError(502,"tesla_upstream_error","Could not verify vehicle access; action denied."); }
  const vehicle=inventory.find(v=>v.id===id && isEligibleVehicle(v));
  if(!vehicle) throw new ApiError(403,"access_denied","Vehicle is not authorized for this account.");
  return {vehicle,token};
}
// Direct commands use the caller's own live Tesla inventory and OAuth grant.
// Tesla verifies that same token for the actual command. The owner-only
// drivers endpoint is not appropriate for a Tesla-authorized additional driver.
async function mapVehicle(vehicle:TeslaVehicleSummary) {
  const existing=await prisma.vehicle.findFirst({where:{id:vehicle.id,teslaVehicleId:vehicle.id}});
  if(existing && existing.vin!==vehicle.vin) throw new ApiError(403,"access_denied","Vehicle identity mismatch.");
  return existing??await prisma.vehicle.create({data:{
    id:vehicle.id,teslaVehicleId:vehicle.id,vin:vehicle.vin,friendlyName:vehicle.displayName,
  }});
}

export async function authorizeLinkedVehicleAction(userId:string,id:string) {
  const {vehicle,token}=await getAuthorizedVehicle(userId,id);
  const dbVehicle=await mapVehicle(vehicle);
  return {role:"linked-account" as const,tokenUserId:userId,tokenResult:token,vehicle,dbVehicle};
}

// Delegating Parle access to somebody else is an owner-only operation.
// Require current Tesla owner proof both when issuing and using guest grants.
export async function authorizeOwnerVehicleAction(userId:string,id:string,_command:string) {
  const {vehicle,token}=await getAuthorizedVehicle(userId,id);
  try {
    const ownerCheck = await axios.get(
      new URL("/api/1/vehicles/" + vehicle.vin + "/drivers", config.teslaBaseUrl).toString(), {
        headers: { Authorization: `Bearer ${token.accessToken}` },
        timeout: config.httpTimeoutMs,
        maxRedirects: 0,
        validateStatus: () => true,
      },
    );
    if ([401, 403, 404].includes(ownerCheck.status)) {
      throw new ApiError(403,"owner_verification_failed",`Tesla ownership verification was rejected (Tesla HTTP ${ownerCheck.status}). No vehicle command was sent.`,{teslaStatus:ownerCheck.status});
    }
    if (ownerCheck.status !== 200) {
      throw new ApiError(502,"owner_verification_failed",`Tesla ownership verification could not complete (Tesla HTTP ${ownerCheck.status}). No vehicle command was sent.`,{teslaStatus:ownerCheck.status});
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502,"owner_verification_failed","Could not reach Tesla for ownership verification. No vehicle command was sent.");
  }
  const dbVehicle=await mapVehicle(vehicle);
  return {role:"owner" as const,tokenUserId:userId,tokenResult:token,ownerUserId:userId,vehicle,dbVehicle};
}
