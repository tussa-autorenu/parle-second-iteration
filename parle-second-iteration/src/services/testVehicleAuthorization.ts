import { config } from "../config/env.js";
import { ApiError } from "../utils/errors.js";
import { fetchUserVehicles, getUserAccessToken, type TeslaVehicleSummary } from "./teslaAccountService.js";
import { prisma } from "../db/prisma.js";

export function isAllowedTestVehicle(v:TeslaVehicleSummary) {
  return Boolean(v.vin && config.allowedVins.has(v.vin.toUpperCase()) && /^\d+$/.test(v.id));
}
export async function getAuthorizedVehicle(userId:string,id:string) {
  // Never authorize using a locally claimed fleet row or merely having a linked account.
  if(!config.allowedUsers.has(userId)) throw new ApiError(403,"access_denied","Not an approved tester.");
  const token=await getUserAccessToken(userId);
  if(!token.ok) throw new ApiError(401,"tesla_auth_error","Link your Tesla account again.");
  let inventory:TeslaVehicleSummary[];
  try { inventory=await fetchUserVehicles(token.accessToken); }
  catch { throw new ApiError(502,"tesla_upstream_error","Could not verify vehicle access; action denied."); }
  const vehicle=inventory.find(v=>v.id===id && isAllowedTestVehicle(v));
  if(!vehicle) throw new ApiError(403,"access_denied","Vehicle is not authorized for this test.");
  return {vehicle,token};
}
export async function authorizeVehicleAction(userId:string,id:string,_command:string) {
  const {vehicle,token}=await getAuthorizedVehicle(userId,id);
  // Build canonical storage mapping from Tesla's freshly verified inventory.
  const existing=await prisma.vehicle.findFirst({where:{id:vehicle.id,teslaVehicleId:vehicle.id}});
  if(existing && existing.vin!==vehicle.vin) throw new ApiError(403,"access_denied","Vehicle identity mismatch.");
  const dbVehicle=existing??await prisma.vehicle.create({data:{
    id:vehicle.id,teslaVehicleId:vehicle.id,vin:vehicle.vin,friendlyName:vehicle.displayName,
  }});
  return {role:"owner" as const,tokenUserId:userId,tokenResult:token,ownerUserId:userId,vehicle,dbVehicle};
}
