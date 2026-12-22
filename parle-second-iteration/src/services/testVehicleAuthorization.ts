import axios from "axios";
import { config } from "../config/env.js";
import { managerGrantKey } from "../config/fleetManagerGrants.js";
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
// Resolve the previously synced local row using the verified Tesla identity.
// Legacy local IDs need not be numeric Tesla IDs. Never create a second row
// for the same VIN or silently choose between conflicting records: that could
// lose the saved VCP setting or split the pending-command reservation.
export async function findLinkedVehicleRecord(vehicle:TeslaVehicleSummary) {
  const matches=await prisma.vehicle.findMany({
    where:{OR:[
      {id:vehicle.id},{teslaVehicleId:vehicle.id},
      {vin:{equals:vehicle.vin,mode:"insensitive"}},
    ]},
    take:2,
  });
  if(matches.length>1) throw new ApiError(409,"command_storage_unavailable","Duplicate vehicle records must be reconciled before commands can run.");
  const existing=matches[0];
  if(existing && (existing.teslaVehicleId!==vehicle.id || existing.vin.toUpperCase()!==vehicle.vin.toUpperCase())) {
    throw new ApiError(403,"access_denied","Vehicle identity mismatch.");
  }
  return existing??null;
}

async function mapVehicle(vehicle:TeslaVehicleSummary) {
  const existing=await findLinkedVehicleRecord(vehicle);
  if(existing) return existing;
  try {
    return await prisma.vehicle.create({data:{
      id:vehicle.id,teslaVehicleId:vehicle.id,vin:vehicle.vin,friendlyName:vehicle.displayName,
    }});
  } catch(error) {
    // A simultaneous action may have created the canonical row first.
    if(error && typeof error==="object" && "code" in error && error.code==="P2002") {
      const created=await findLinkedVehicleRecord(vehicle);
      if(created) return created;
    }
    throw error;
  }
}

export async function authorizeLinkedVehicleAction(userId:string,id:string) {
  const {vehicle,token}=await getAuthorizedVehicle(userId,id);
  const dbVehicle=await mapVehicle(vehicle);
  return {role:"linked-account" as const,tokenUserId:userId,tokenResult:token,vehicle,dbVehicle};
}

// Delegation requires either current Tesla owner proof or a server-configured,
// owner-approved fleet-manager grant for this exact verified user and VIN.
// Both paths start with the same live Tesla inventory authorization. This
// function is re-run on invite issuance, redemption and every guest dispatch.
export async function authorizeOwnerVehicleAction(userId:string,id:string,_command:string) {
  const {vehicle,token}=await getAuthorizedVehicle(userId,id);
  if(config.fleetManagerGrants.has(managerGrantKey(userId,vehicle.vin))) {
    const dbVehicle=await mapVehicle(vehicle);
    return {role:"fleet-manager" as const,tokenUserId:userId,tokenResult:token,ownerUserId:userId,vehicle,dbVehicle};
  }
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
      throw new ApiError(403,"owner_verification_failed",`Tesla ownership verification was rejected (Tesla HTTP ${ownerCheck.status}). Use the owner account or an approved fleet-manager grant for this vehicle. No vehicle command was sent.`,{teslaStatus:ownerCheck.status});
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
