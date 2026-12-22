import { prisma } from "../db/prisma.js";
import { ApiError } from "../utils/errors.js";
import type { TeslaApi } from "../tesla/teslaApi.js";
import { config } from "../config/env.js";

export type CommandName = "wake" | "unlock" | "enable-drive" | "lock" | "ready-vehicle";
const enums = {wake:"WAKE",unlock:"UNLOCK","enable-drive":"ENABLE_DRIVE",lock:"LOCK","ready-vehicle":"READY_VEHICLE"} as const;
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const uncertain=()=>new ApiError(409,"command_rejected","Command outcome is unconfirmed. Check the actual vehicle before issuing another command.");

export async function runCommand(p:{vehicleId:string;teslaVehicleId:string;command:CommandName;requestId:string;triggeredBy:string;tesla:TeslaApi; beforeDispatch?:()=>Promise<void>}) {
  const key={vehicleId:p.vehicleId,requestId:p.requestId,command:enums[p.command]};
  let reservation: {id:string};
  try {
    reservation=await prisma.commandLog.create({data:{...key,triggeredBy:p.triggeredBy,result:"PENDING"},select:{id:true}});
  } catch {
    // A duplicate request or another in-flight command must not send anything to Tesla.
    const previous=await prisma.commandLog.findUnique({where:{vehicleId_requestId_command:key}});
    if(previous?.triggeredBy===p.triggeredBy && previous.result==="SUCCESS") return {replay:true,result:"SUCCESS",teslaStatus:previous.teslaStatus};
    throw uncertain();
  }
  let status:number|null=null;
  let dispatched=false;
  const checkDispatch=async()=>{ await p.beforeDispatch?.(); dispatched=true; };
  try {
    const t=p.tesla,id=p.teslaVehicleId;
    if(p.command==="wake") {
      await checkDispatch();
      status=(await t.wake(id)).teslaStatus;
    } else {
      let state:{onlineStatus:string};
      try { state=await t.getState(id); }
      catch(error) {
        if(error instanceof ApiError && ["vehicle_asleep_or_offline","offline"].includes(error.reason)) state={onlineStatus:"ASLEEP"};
        else throw error;
      }
      if(state.onlineStatus!=="AWAKE") {
        await checkDispatch();
        await t.wake(id);
        const deadline=Date.now()+config.wakeTimeoutSeconds*1000;
        while(Date.now()<deadline) {
          await sleep(config.wakePollIntervalMs);
          try { state=await t.getState(id); if(state.onlineStatus==="AWAKE") break; }
          catch { /* bounded polling; never repeat a control command */ }
        }
      }
      if(state.onlineStatus!=="AWAKE") throw new ApiError(409,"asleep_timeout","Vehicle did not wake.");
      await checkDispatch();
      switch(p.command) {
        case "lock": status=(await t.lock(id)).teslaStatus; break;
        case "unlock": status=(await t.unlock(id)).teslaStatus; break;
        case "enable-drive": status=(await t.enableDrive(id)).teslaStatus; break;
        case "ready-vehicle":
          await t.unlock(id);
          await checkDispatch();
          status=(await t.enableDrive(id)).teslaStatus;
          break;
      }
    }
    await prisma.commandLog.update({where:{id:reservation.id},data:{result:"SUCCESS",teslaStatus:status}});
    return {replay:false,result:"SUCCESS",teslaStatus:status};
  } catch (error) {
    if (!dispatched) {
      await prisma.commandLog.update({where:{id:reservation.id},data:{result:"FAIL",errorReason:error instanceof ApiError?error.reason:"unknown"}}).catch(()=>undefined);
      throw error;
    }
    // An upstream timeout or partial ready flow may have taken effect. Never
    // replay it. Keep the reservation PENDING until a test admin reconciles it.
    const reason=error instanceof ApiError?error.reason:"unknown";
    await prisma.commandLog.update({where:{id:reservation.id},data:{errorReason:reason}}).catch(()=>undefined);
    if(error instanceof ApiError && ["asleep_timeout","vcp_required","tesla_pairing_required","mobile_access_disabled","vehicle_in_service"].includes(error.reason)) {
      // Only release known safe failures. A partially completed ready is uncertain.
      if(p.command!=="ready-vehicle") {
        await prisma.commandLog.update({where:{id:reservation.id},data:{result:"FAIL"}}).catch(()=>undefined);
        throw error;
      }
    }
    throw uncertain();
  }
}
