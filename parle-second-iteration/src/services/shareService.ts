import { randomBytes, randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import type { TemporaryVehicleAccess, VehicleShareCode } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { ApiError } from "../utils/errors.js";
import { authorizeOwnerVehicleAction } from "./testVehicleAuthorization.js";
import { sealToken, openToken } from "./tokenEncryption.js";
import { createTeslaClient, createTeslaProxyClient } from "../clients/teslaClient.js";
import { TeslaApi } from "../tesla/teslaApi.js";
import { runCommand, type CommandName } from "./commandService.js";

export const durations = [1, 15, 60, 1440, 2880, 10080] as const;
const durationSchema = z.number().int().refine(n => (durations as readonly number[]).includes(n));
const metadataSchema = z.object({
  id: z.string(), ownerUserId: z.string(), accountId: z.string().min(1),
  vehicleId: z.string(), vin: z.string(), friendlyName: z.string().nullable(),
  guestEmail: z.string().email(), minutes: durationSchema, allowDrive: z.boolean(), expiresAt: z.string(),
}).strict();
const grantSchema = metadataSchema.extend({
  guestUserId: z.string(), shareCodeId: z.string(), startsAt: z.string(),
});
type CodeMetadata = z.infer<typeof metadataSchema>;
type GrantMetadata = z.infer<typeof grantSchema>;
export type GuestCommand = Exclude<CommandName, "ready-vehicle">;
const denied=()=>new ApiError(403,"access_denied","Share is invalid, expired, revoked, or not assigned to this account.");
const digest=(code:string)=>createHash("sha256").update(code).digest("hex");
const now=()=>new Date();
const formatCode=(code:string)=>code.match(/.{1,4}/g)!.join("-");
const normalizeCode=(input:string)=>input.replace(/[\s-]/g,"").toUpperCase();
const permissions=(allowDrive:boolean)=>({status:true,wake:true,lock:true,unlock:true,ready:false,enableDrive:allowDrive});
function rowMatches(m:CodeMetadata,row:VehicleShareCode|TemporaryVehicleAccess) {
  return m.id===row.id && m.ownerUserId===row.ownerUserId && m.vehicleId===row.vehicleId &&
    m.vin===row.vin && m.friendlyName===row.friendlyName && m.expiresAt===row.expiresAt.toISOString();
}
function readCode(row:VehicleShareCode, prefix?:string):CodeMetadata|null {
  try {
    const match=/^v2:([a-f0-9]{64}):(.+)$/.exec(row.code);
    if(!match || (prefix && match[1]!==prefix)) return null;
    const m=metadataSchema.parse(JSON.parse(openToken(match[2],row.ownerUserId,"share-code-v2:"+match[1])));
    return rowMatches(m,row)?m:null;
  } catch { return null; }
}
function readGrant(row:TemporaryVehicleAccess):GrantMetadata|null {
  try {
    const envelope=z.object({v2:z.string()}).strict().parse(row.permissions).v2;
    const m=grantSchema.parse(JSON.parse(openToken(envelope,row.ownerUserId,"share-grant-v2")));
    return rowMatches(m,row) && m.guestUserId===row.guestUserId && m.shareCodeId===row.shareCodeId &&
      m.startsAt===row.startsAt.toISOString()?m:null;
  } catch { return null; }
}
async function currentAccount(ownerUserId:string,accountId:string) {
  const account=await prisma.teslaAccount.findUnique({where:{userId:ownerUserId},select:{id:true}});
  if(account?.id!==accountId) throw denied();
}
const grantView=(m:GrantMetadata)=>({
  id:m.id,vehicleId:m.vehicleId,friendlyName:m.friendlyName,guestEmail:m.guestEmail,
  startsAt:m.startsAt,expiresAt:m.expiresAt,permissions:permissions(m.allowDrive),
});
const inviteView=(m:CodeMetadata)=>({
  id:m.id,vehicleId:m.vehicleId,friendlyName:m.friendlyName,guestEmail:m.guestEmail,
  minutes:m.minutes,allowDrive:m.allowDrive,expiresAt:m.expiresAt,
});

export async function createShare(ownerUserId:string, input:{vehicleId:string;guestEmail:string;minutes:number;allowDrive:boolean}) {
  const auth=await authorizeOwnerVehicleAction(ownerUserId,input.vehicleId,"share");
  await currentAccount(ownerUserId,auth.tokenResult.accountId);
  const raw=randomBytes(10).toString("hex").toUpperCase(), hash=digest(raw);
  const m:CodeMetadata=metadataSchema.parse({
    id:randomUUID(),ownerUserId,accountId:auth.tokenResult.accountId,vehicleId:auth.vehicle.id,
    vin:auth.vehicle.vin,friendlyName:auth.vehicle.displayName,guestEmail:input.guestEmail.trim().toLowerCase(),
    minutes:input.minutes,allowDrive:input.allowDrive,expiresAt:new Date(Date.now()+15*60_000).toISOString(),
  });
  await prisma.vehicleShareCode.create({data:{
    id:m.id,ownerUserId,vehicleId:m.vehicleId,vin:m.vin,friendlyName:m.friendlyName,
    code:"v2:"+hash+":"+sealToken(JSON.stringify(m),ownerUserId,"share-code-v2:"+hash),
    expiresAt:new Date(m.expiresAt),
  }});
  return {...inviteView(m),code:formatCode(raw)};
}
export async function redeemShare(guestUserId:string,verifiedEmail:string|null|undefined,code:string) {
  const value=normalizeCode(code);
  if(!verifiedEmail || !/^[A-F0-9]{20}$/.test(value)) throw denied();
  const hash=digest(value);
  const row=await prisma.vehicleShareCode.findFirst({where:{code:{startsWith:"v2:"+hash+":"},isActive:true,expiresAt:{gt:now()}}});
  if(!row || row.ownerUserId===guestUserId) throw denied();
  const m=readCode(row,hash);
  if(!m || m.guestEmail!==verifiedEmail) throw denied();
  const auth=await authorizeOwnerVehicleAction(m.ownerUserId,m.vehicleId,"share");
  if(auth.vehicle.vin!==m.vin || auth.tokenResult.accountId!==m.accountId) throw denied();
  await currentAccount(m.ownerUserId,m.accountId);
  const startsAt=now();
  const grant:GrantMetadata={...m,id:randomUUID(),guestUserId,shareCodeId:m.id,startsAt:startsAt.toISOString(),
    expiresAt:new Date(startsAt.getTime()+m.minutes*60_000).toISOString()};
  await prisma.$transaction(async tx=>{
    const consumed=await tx.vehicleShareCode.updateMany({where:{id:row.id,code:row.code,isActive:true,expiresAt:{gt:now()}},data:{isActive:false}});
    if(consumed.count!==1) throw denied();
    await tx.temporaryVehicleAccess.create({data:{
      id:grant.id,ownerUserId:grant.ownerUserId,guestUserId,vehicleId:grant.vehicleId,vin:grant.vin,
      friendlyName:grant.friendlyName,shareCodeId:grant.shareCodeId,startsAt,expiresAt:new Date(grant.expiresAt),
      permissions:{v2:sealToken(JSON.stringify(grant),grant.ownerUserId,"share-grant-v2")},
    }});
  });
  return grantView(grant);
}
export async function listSharing(userId:string) {
  const time=now();
  const [codes,grants]=await Promise.all([
    prisma.vehicleShareCode.findMany({where:{ownerUserId:userId,isActive:true,expiresAt:{gt:time}},orderBy:{createdAt:"desc"},take:100}),
    prisma.temporaryVehicleAccess.findMany({where:{OR:[{ownerUserId:userId},{guestUserId:userId}],revokedAt:null,startsAt:{lte:time},expiresAt:{gt:time}},orderBy:{createdAt:"desc"},take:100}),
  ]);
  const asOwner:ReturnType<typeof grantView>[]=[], asGuest:ReturnType<typeof grantView>[]=[], invites:ReturnType<typeof inviteView>[]=[];
  for(const row of codes) {
    const m=readCode(row);
    if(m) { try { await currentAccount(m.ownerUserId,m.accountId); invites.push(inviteView(m)); } catch(error) { if(!(error instanceof ApiError)) throw error; } }
  }
  for(const row of grants) {
    const m=readGrant(row);
    if(!m) continue;
    try { await currentAccount(m.ownerUserId,m.accountId); } catch(error) { if(error instanceof ApiError) continue; throw error; }
    if(m.ownerUserId===userId) asOwner.push(grantView(m));
    if(m.guestUserId===userId) asGuest.push(grantView(m));
  }
  return {invites,asOwner,asGuest};
}
export async function cancelInvite(userId:string,id:string) {
  const outcome=await prisma.vehicleShareCode.updateMany({where:{id,ownerUserId:userId,isActive:true},data:{isActive:false}});
  if(outcome.count!==1) throw denied();
}
export async function revokeShare(userId:string,id:string) {
  const outcome=await prisma.temporaryVehicleAccess.updateMany({
    where:{id,OR:[{ownerUserId:userId},{guestUserId:userId}],revokedAt:null},data:{revokedAt:now()},
  });
  if(outcome.count!==1) throw denied();
}
async function getGrant(userId:string,id:string,command?:GuestCommand) {
  const row=await prisma.temporaryVehicleAccess.findFirst({where:{
    id,guestUserId:userId,revokedAt:null,startsAt:{lte:now()},expiresAt:{gt:now()},
  }});
  const m=row&&readGrant(row);
  if(!m || m.guestUserId!==userId || (command==="enable-drive"&&!m.allowDrive)) throw denied();
  await currentAccount(m.ownerUserId,m.accountId);
  return m;
}
async function authorizeGuest(userId:string,id:string,command?:GuestCommand) {
  const grant=await getGrant(userId,id,command);
  const auth=await authorizeOwnerVehicleAction(grant.ownerUserId,grant.vehicleId,command??"status");
  if(auth.vehicle.vin!==grant.vin || auth.tokenResult.accountId!==grant.accountId) throw denied();
  // Recheck after Tesla network calls; a revoked or expired grant cannot dispatch.
  await getGrant(userId,id,command);
  return {grant,auth};
}
export async function sharedStatus(userId:string,id:string) {
  const {auth}=await authorizeGuest(userId,id);
  const token=auth.tokenResult.accessToken;
  const tesla=new TeslaApi(createTeslaClient(token),null,null,token);
  const state=await tesla.getState(auth.vehicle.id);
  await getGrant(userId,id);
  return {state:state.onlineStatus==="AWAKE"?"online":state.onlineStatus.toLowerCase(),
    batteryLevel:state.batteryPercent,isLocked:state.lockStatus==="LOCKED"?true:state.lockStatus==="UNLOCKED"?false:null};
}
export async function sharedCommand(userId:string,id:string,command:GuestCommand,requestId:string) {
  const {grant,auth}=await authorizeGuest(userId,id,command);
  const token=auth.tokenResult.accessToken,proxy=createTeslaProxyClient(token);
  const tesla=new TeslaApi(createTeslaClient(token),proxy,auth.vehicle.vin,token);
  let currentToken=token;
  // Shared drivers use the same capability-based route as linked accounts.
  tesla.commandMode=auth.dbVehicle.vcpRequired === true && proxy
    ? "command_protocol_proxy" : "direct_fleet_rest";
  const result=await runCommand({
    vehicleId:auth.dbVehicle.id,teslaVehicleId:auth.vehicle.id,triggeredBy:userId,command,requestId,tesla,
    // Called before wake and again before the physical control, including after wake polling.
    beforeDispatch:async()=>{
      const fresh=await authorizeGuest(userId,id,command);
      if(fresh.grant.accountId!==grant.accountId || fresh.grant.vin!==grant.vin ||
        fresh.grant.vehicleId!==grant.vehicleId || fresh.auth.dbVehicle.id!==auth.dbVehicle.id) throw denied();
      // A normal refresh of the same owner account is not a revoked share.
      // Forward the newly verified token to both clients before this step.
      if(fresh.auth.tokenResult.accessToken!==currentToken) {
        currentToken=fresh.auth.tokenResult.accessToken;
        tesla.refreshAuthHeader(currentToken);
      }
    },
  });
  return {...result,command,requestId,role:"guest"};
}
