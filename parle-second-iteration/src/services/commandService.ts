import { prisma } from "../db/prisma.js";
import { ApiError } from "../utils/errors.js";
import { getCommandRefusal } from "../tesla/commandResponse.js";
import type { TeslaApi } from "../tesla/teslaApi.js";
import { config } from "../config/env.js";
import { markVcpRequired } from "./vehicleService.js";

export type CommandName = "wake" | "unlock" | "enable-drive" | "lock" | "ready-vehicle";
const enums = {wake:"WAKE",unlock:"UNLOCK","enable-drive":"ENABLE_DRIVE",lock:"LOCK","ready-vehicle":"READY_VEHICLE"} as const;
type Step = "wake" | "unlock" | "lock" | "enable-drive";
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const isControlStep=(step:Step|"status")=>step==="lock"||step==="unlock"||step==="enable-drive";
// Explicit client/auth/precondition rejections. Do not treat a response timeout,
// network disconnect, 5xx, or missing confirmation as proof of non-execution.
const definiteRejections=new Set([400,401,403,404,405,406,412,421,422,423,429,451]);
const upstreamStatus=(error:unknown)=>{
  const n=error instanceof ApiError?error.details?.teslaStatus:null;
  return typeof n==="number"&&Number.isInteger(n)&&n>=100&&n<=599?n:null;
};
const dbCode=(error:unknown)=>{
  const code=error&&typeof error==="object"&&"code" in error?error.code:null;
  return typeof code==="string"&&/^P\d{4}$/.test(code)?code:undefined;
};
const failureReason=(error:unknown)=>error instanceof ApiError?error.reason:"unknown";
const label=(value:string)=>value.toLowerCase().replace(/_/g,"-");
const safeReason=(value:string|null|undefined)=>value&&/^[a-z_]{1,64}$/.test(value)?value:null;
function storageFailure(error:unknown, message="Parle could not reserve this command in the database. No new vehicle command was sent. Check the database migrations and permissions.") {
  return new ApiError(503,"command_storage_unavailable",message,{databaseCode:dbCode(error)});
}
function priorPending(row:{triggeredBy:string;command:string;errorReason?:string|null;teslaStatus?:number|null},actor:string) {
  // Do not reveal another driver's command details.
  const own=row.triggeredBy===actor;
  const reason=own?safeReason(row.errorReason):null;
  const status=own&&typeof row.teslaStatus==="number"?row.teslaStatus:null;
  const detail=own?` (${label(row.command)}${reason?": "+reason:""}${status?"; Tesla HTTP "+status:""})`:"";
  return new ApiError(409,"command_pending",`An earlier vehicle command is still pending${detail}. No new command was sent. A test administrator must reconcile the earlier outcome before retrying.`,{teslaStatus:status});
}

export async function runCommand(p:{vehicleId:string;teslaVehicleId:string;command:CommandName;requestId:string;triggeredBy:string;tesla:TeslaApi;beforeDispatch?:()=>Promise<void>}) {
  const key={vehicleId:p.vehicleId,requestId:p.requestId,command:enums[p.command]};
  let reservation:{id:string};
  try {
    reservation=await prisma.commandLog.create({data:{...key,triggeredBy:p.triggeredBy,result:"PENDING"},select:{id:true}});
  } catch(error) {
    // Inspect the recorded state, not an exception's raw text. Even if a DB
    // write timed out we never dispatch without an acknowledged reservation.
    let previous, pending;
    try {
      previous=await prisma.commandLog.findUnique({where:{vehicleId_requestId_command:key}});
      if(previous?.triggeredBy===p.triggeredBy && previous.result==="SUCCESS") return {replay:true,result:"SUCCESS",teslaStatus:previous.teslaStatus};
      pending=await prisma.commandLog.findFirst({where:{vehicleId:p.vehicleId,result:"PENDING"},select:{triggeredBy:true,command:true,errorReason:true,teslaStatus:true}});
    } catch { throw storageFailure(error); }
    if(pending) throw priorPending(pending,p.triggeredBy);
    if(previous) throw new ApiError(409,"command_pending","This request ID has already been recorded. No new vehicle command was sent.");
    // A missing PENDING enum/table, DB permissions, or infrastructure failure
    // is not an uncertain Tesla outcome. The new command never left Parle.
    throw storageFailure(error);
  }

  let stage:Step|"status"="status";
  let inFlight=false;
  const confirmed:Step[]=[];
  let status:number|null=null;
  let alreadyUnlocked=false;
  async function dispatch(step:Step, action:()=>Promise<{teslaStatus:number}>) {
    stage=step;
    await p.beforeDispatch?.();
    inFlight=true;
    const result=await action();
    inFlight=false;
    confirmed.push(step);
    return result.teslaStatus;
  }
  try {
    const t=p.tesla,id=p.teslaVehicleId;
    if(p.command==="wake") {
      status=await dispatch("wake",()=>t.wake(id));
    } else {
      let state:{onlineStatus:string;lockStatus?:string};
      try { state=await t.getState(id); }
      catch(error) {
        if(error instanceof ApiError && ["vehicle_asleep_or_offline","offline"].includes(error.reason)) state={onlineStatus:"ASLEEP"};
        else throw error;
      }
      if(state.onlineStatus!=="AWAKE") {
        await dispatch("wake",()=>t.wake(id));
        stage="status";
        const deadline=Date.now()+config.wakeTimeoutSeconds*1000;
        while(Date.now()<deadline) {
          await sleep(config.wakePollIntervalMs);
          try { state=await t.getState(id); if(state.onlineStatus==="AWAKE") break; }
          catch(error) {
            // Only an asleep/unavailable response is expected during wake.
            // Surface authorization and other failures immediately as before.
            if(!(error instanceof ApiError && ["vehicle_asleep_or_offline","offline"].includes(error.reason))) throw error;
          }
        }
      }
      if(state.onlineStatus!=="AWAKE") throw new ApiError(409,"asleep_timeout","Vehicle did not wake.");
      switch(p.command) {
        case "lock": status=await dispatch("lock",()=>t.lock(id)); break;
        case "unlock": status=await dispatch("unlock",()=>t.unlock(id)); break;
        case "enable-drive": status=await dispatch("enable-drive",()=>t.enableDrive(id)); break;
        case "ready-vehicle":
          // Avoid sending a redundant unlock when live state confirms it.
          alreadyUnlocked=state.lockStatus==="UNLOCKED";
          if (!alreadyUnlocked) {
            try { await dispatch("unlock",()=>t.unlock(id)); }
            catch (error) {
              // A concurrent unlock can make the initial read stale. Continue
              // only on a recognized refusal AND a fresh live unlocked state;
              // no automatic command replay, and drive authorization is rechecked.
              if (!inFlight || !(error instanceof ApiError) ||
                  error.details?.refusalCode!=="already_unlocked" ||
                  upstreamStatus(error)!==200) throw error;
              const latest=await t.getState(id).catch(()=>null);
              if (latest?.onlineStatus!=="AWAKE" || latest.lockStatus!=="UNLOCKED") throw error;
              inFlight=false;
              alreadyUnlocked=true;
            }
          }
          status=await dispatch("enable-drive",()=>t.enableDrive(id));
          break;
      }
    }
  } catch(error) {
    const reason=failureReason(error), httpStatus=upstreamStatus(error);
    const via=error instanceof ApiError?error.details?.via:undefined;
    const refusal=error instanceof ApiError && httpStatus!==null && httpStatus>=200 && httpStatus<300
      ? getCommandRefusal(error.details?.refusalCode) : null;
    const confirmation=error instanceof ApiError?error.details?.confirmation:undefined;
    const diagnostics={teslaStatus:httpStatus,stage,upstreamReason:refusal?.code??reason,via,confirmation,confirmedSteps:confirmed};
    // Only an explicit HTTP or understood vehicle refusal is definitive once dispatched.
    // An acknowledged wake or unlock is not itself an unresolved operation;
    // for a multi-step Ready command, report that known partial result.
    const rejected=inFlight&&httpStatus!==null&&(definiteRejections.has(httpStatus)||refusal!==null);
    const ambiguous=inFlight&&!rejected;
    const partial=confirmed.some(step=>step!=="wake");
    // Learn only from an explicit, definitive VCP refusal on direct REST.
    // Persist the route for the next separately authorized request; never
    // automatically replay a failed or partially completed command.
    let vcpDetected=false;
    if(rejected && isControlStep(stage) && reason==="vcp_required" &&
       (httpStatus===403 || httpStatus===422 || refusal?.code==="vcp_required") &&
       error instanceof ApiError && error.details?.via==="direct_fleet_rest") {
      try { await markVcpRequired(p.vehicleId); vcpDetected=true; }
      catch { /* retain the original rejection even if capability storage fails */ }
    }
    const prefix=partial?`Tesla acknowledged ${confirmed.join(", ")}, but `:alreadyUnlocked?"The vehicle was already unlocked, but ":"";
    const outcomeMessage=refusal
      ? `${prefix}${stage} did not complete. ${refusal.message} (Tesla HTTP ${httpStatus}). No automatic retry was made.`
      : null;
    const uncertainMessage=ambiguous && ["missing_result","contradictory_result","unclassified_false"].includes(String(confirmation))
      ? `${prefix}${stage} outcome is unconfirmed (Tesla HTTP ${httpStatus}; ${confirmation}). No automatic retry was made.`
      : null;
    try {
      await prisma.commandLog.update({where:{id:reservation.id},data:{
        result:ambiguous?"PENDING":"FAIL",errorReason:refusal?.code??reason,teslaStatus:httpStatus,
        ...((outcomeMessage||uncertainMessage)&&{errorMessage:outcomeMessage??uncertainMessage}),
      }});
    } catch(recordError) {
      throw storageFailure(recordError,`Parle could not record the outcome of the ${p.command} request. Check the actual vehicle before issuing another command.`);
    }
    if(ambiguous) {
      const context=httpStatus!==null?`Tesla HTTP ${httpStatus}; ${reason}`:reason;
      throw new ApiError(409,"command_rejected",`${prefix}the ${stage} command outcome is unconfirmed (${context}). Check the actual vehicle before issuing another command.`,diagnostics);
    }
    if(rejected||partial) {
      const detail=httpStatus!==null?`Tesla HTTP ${httpStatus}; ${reason}`:reason;
      const nextRoute=vcpDetected?" Tesla requires signed commands for this vehicle; the requirement has been saved for future requests.":"";
      throw new ApiError(409,"command_denied", (outcomeMessage??`${prefix}${stage} did not complete (${detail}). No automatic retry was made.`)+nextRoute,diagnostics);
    }
    // The target command was never dispatched. Preserve useful typed feedback
    // while avoiding raw upstream strings or driver data.
    if(error instanceof ApiError) {
      if(["access_denied","owner_verification_failed","asleep_timeout"].includes(error.reason)) throw error;
      throw new ApiError(error.statusCode,error.reason,`Could not complete the pre-command vehicle check (${httpStatus!==null?"Tesla HTTP "+httpStatus+"; ":""}${reason}). No target command was sent.`,diagnostics);
    }
    throw new ApiError(502,"command_denied","Could not complete the pre-command vehicle check. No target command was sent.",{stage});
  }

  // Tesla confirmed success. A failed DB update must not be treated as a
  // failed vehicle command or automatically repeated.
  try {
    await prisma.commandLog.update({where:{id:reservation.id},data:{result:"SUCCESS",teslaStatus:status}});
  } catch(error) {
    throw storageFailure(error,"Tesla acknowledged the command, but Parle could not save its result. Check the actual vehicle before issuing another command.");
  }
  return {replay:false,result:"SUCCESS",teslaStatus:status};
}
