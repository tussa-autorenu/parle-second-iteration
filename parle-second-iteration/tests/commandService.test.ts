import { describe,it,expect,vi,beforeEach } from "vitest";
const m=vi.hoisted(()=>({create:vi.fn(),findUnique:vi.fn(),findFirst:vi.fn(),update:vi.fn(),vehicleUpdate:vi.fn()}));
vi.mock("../src/db/prisma.js",()=>({prisma:{commandLog:m,vehicle:{update:m.vehicleUpdate}}}));
process.env.DATABASE_URL="postgresql://test:test@localhost:5432/test";
process.env.TESLA_BASE_URL="https://fleet-api.prd.na.vn.cloud.tesla.com";
const {runCommand}=await import("../src/services/commandService.js");
const tesla={getState:vi.fn(),wake:vi.fn(),lock:vi.fn(),unlock:vi.fn(),enableDrive:vi.fn()};
const p={vehicleId:"123",teslaVehicleId:"123",requestId:"test-id",command:"unlock" as const,triggeredBy:"owner",tesla:tesla as any};
beforeEach(()=>{
 vi.resetAllMocks();m.create.mockResolvedValue({id:"reservation"});m.update.mockResolvedValue({});
 tesla.getState.mockResolvedValue({onlineStatus:"AWAKE"});tesla.unlock.mockResolvedValue({teslaStatus:200});tesla.wake.mockResolvedValue({teslaStatus:200});
});
describe("one-shot command safety",()=>{
 it("reserves before sending command, records success",async()=>{
   await expect(runCommand(p)).resolves.toMatchObject({result:"SUCCESS"});
   expect(m.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({result:"PENDING",triggeredBy:"owner"})}));
   expect(m.create.mock.invocationCallOrder[0]).toBeLessThan(tesla.unlock.mock.invocationCallOrder[0]);
   expect(m.update).toHaveBeenCalledWith(expect.objectContaining({data:{result:"SUCCESS",teslaStatus:200}}));
 });
 it("duplicate success replays only to same actor, no command dispatch",async()=>{
   m.create.mockRejectedValue(new Error("unique"));m.findUnique.mockResolvedValue({result:"SUCCESS",triggeredBy:"owner"});
   await expect(runCommand(p)).resolves.toMatchObject({replay:true});
   expect(tesla.unlock).not.toHaveBeenCalled();
 });
 it("other actor's request cannot be replayed",async()=>{
   m.create.mockRejectedValue(new Error("unique"));m.findUnique.mockResolvedValue({result:"SUCCESS",triggeredBy:"other"});
   await expect(runCommand(p)).rejects.toMatchObject({statusCode:409});
   expect(tesla.unlock).not.toHaveBeenCalled();
 });
 it("does not send a command when reservation is blocked",async()=>{
   m.create.mockRejectedValue(new Error("unique"));m.findUnique.mockResolvedValue(null);
   m.findFirst.mockResolvedValue({triggeredBy:"owner",command:"UNLOCK",errorReason:"auth_expired_or_invalid",teslaStatus:403});
   await expect(runCommand(p)).rejects.toMatchObject({statusCode:409,reason:"command_pending",message:expect.stringContaining("Tesla HTTP 403")});
   expect(tesla.unlock).not.toHaveBeenCalled();
 });
 it("identifies a reservation failure as a DB problem, not a Tesla timeout",async()=>{
   m.create.mockRejectedValue(Object.assign(new Error("private DB connection info"),{code:"P2022"}));
   m.findUnique.mockResolvedValue(null);m.findFirst.mockResolvedValue(null);
   await expect(runCommand(p)).rejects.toMatchObject({statusCode:503,reason:"command_storage_unavailable",message:expect.stringContaining("No new vehicle command was sent"),details:{databaseCode:"P2022"}});
   expect(tesla.getState).not.toHaveBeenCalled();
   expect(tesla.unlock).not.toHaveBeenCalled();
 });
 it("does not expose details of another driver's pending command",async()=>{
   m.create.mockRejectedValue(new Error("unique"));
   m.findFirst.mockResolvedValue({triggeredBy:"other",command:"ENABLE_DRIVE",errorReason:"auth_expired_or_invalid",teslaStatus:403});
   try {await runCommand(p);throw new Error("Should be blocked");}
   catch(error:any) {
     expect(error.reason).toBe("command_pending");
     expect(error.message).not.toContain("enable-drive");
     expect(error.message).not.toContain("403");
   }
   expect(tesla.unlock).not.toHaveBeenCalled();
 });
 it.each([401,403,404,412,429])("records explicit Tesla HTTP %s rejection, releases reservation, and does not retry",async(status)=>{
   const {ApiError}=await import("../src/utils/errors.js");
   tesla.unlock.mockRejectedValue(new ApiError(502,"auth_expired_or_invalid","private upstream text",{teslaStatus:status}));
   await expect(runCommand(p)).rejects.toMatchObject({reason:"command_denied",message:expect.stringContaining("Tesla HTTP "+status)});
   expect(tesla.unlock).toHaveBeenCalledTimes(1);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"FAIL",errorReason:"auth_expired_or_invalid",teslaStatus:status}});
 });
 it.each([403,422])("remembers an explicit direct REST VCP refusal (HTTP %s) without replaying",async(status)=>{
   const {ApiError}=await import("../src/utils/errors.js");
   tesla.unlock.mockRejectedValue(new ApiError(502,"vcp_required","unsigned command",{teslaStatus:status,via:"direct_fleet_rest"}));
   await expect(runCommand(p)).rejects.toMatchObject({reason:"command_denied",message:expect.stringContaining("requirement has been saved")});
   expect(m.vehicleUpdate).toHaveBeenCalledWith({where:{id:"123"},data:{vcpRequired:true,lastCapabilityCheckedAt:expect.any(Date)}});
   expect(tesla.unlock).toHaveBeenCalledTimes(1);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"FAIL",errorReason:"vcp_required",teslaStatus:status}});
 });
 it.each([["auth_expired_or_invalid",403,"direct_fleet_rest"],["vcp_required",403,"command_protocol_proxy"],["vcp_required",503,"direct_fleet_rest"]])("does not change routing for %s HTTP %s via %s",async(reason,status,via)=>{
   const {ApiError}=await import("../src/utils/errors.js");
   tesla.unlock.mockRejectedValue(new ApiError(502,reason,"error",{teslaStatus:status,via}));
   await expect(runCommand(p)).rejects.toBeInstanceOf(ApiError);
   expect(m.vehicleUpdate).not.toHaveBeenCalled();
   expect(tesla.unlock).toHaveBeenCalledTimes(1);
 });
 it.each([200,408,500,503,504])("keeps ambiguous response HTTP %s pending",async(status)=>{
   const {ApiError}=await import("../src/utils/errors.js");
   tesla.unlock.mockRejectedValue(new ApiError(502,"command_rejected","private error",{teslaStatus:status}));
   await expect(runCommand(p)).rejects.toMatchObject({reason:"command_rejected",message:expect.stringContaining("unconfirmed")});
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"PENDING",errorReason:"command_rejected",teslaStatus:status}});
   expect(tesla.unlock).toHaveBeenCalledTimes(1);
 });
 it("reports a confirmed unlock followed by a rejected drive as partial, not uncertain",async()=>{
   const {ApiError}=await import("../src/utils/errors.js");
   tesla.enableDrive.mockRejectedValue(new ApiError(502,"auth_expired_or_invalid","private upstream text",{teslaStatus:403}));
   await expect(runCommand({...p,command:"ready-vehicle"})).rejects.toMatchObject({reason:"command_denied",message:expect.stringContaining("Tesla acknowledged unlock")});
   expect(tesla.unlock).toHaveBeenCalledTimes(1);
   expect(tesla.enableDrive).toHaveBeenCalledTimes(1);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"FAIL",errorReason:"auth_expired_or_invalid",teslaStatus:403}});
 });
 it("keeps partial ready pending when the drive outcome is unclear",async()=>{
   tesla.enableDrive.mockRejectedValue(new Error("timeout"));
   await expect(runCommand({...p,command:"ready-vehicle"})).rejects.toMatchObject({reason:"command_rejected",message:expect.stringContaining("Tesla acknowledged unlock")});
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"PENDING",errorReason:"unknown",teslaStatus:null}});
 });
 it("does not mark a confirmed Tesla success as FAIL if DB persistence fails",async()=>{
   m.update.mockRejectedValue(new Error("DB offline"));
   await expect(runCommand(p)).rejects.toMatchObject({reason:"command_storage_unavailable",message:expect.stringContaining("Tesla acknowledged the command")});
   expect(m.update).toHaveBeenCalledTimes(1);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"SUCCESS",teslaStatus:200}});
   expect(tesla.unlock).toHaveBeenCalledTimes(1);
 });
 it("dispatches an authorized guest drive exactly once after the authorization check",async()=>{
   const check=vi.fn().mockResolvedValue(undefined);
   tesla.enableDrive.mockResolvedValue({teslaStatus:200});
   await expect(runCommand({...p,triggeredBy:"guest",command:"enable-drive",beforeDispatch:check})).resolves.toMatchObject({result:"SUCCESS"});
   expect(check).toHaveBeenCalledTimes(1);
   expect(check.mock.invocationCallOrder[0]).toBeLessThan(tesla.enableDrive.mock.invocationCallOrder[0]);
   expect(tesla.enableDrive).toHaveBeenCalledTimes(1);
 });
 it("does not dispatch drive when a grant expires just before the control",async()=>{
   const {ApiError}=await import("../src/utils/errors.js");
   await expect(runCommand({...p,command:"enable-drive",beforeDispatch:async()=>{throw new ApiError(403,"access_denied","Expired")}})).rejects.toMatchObject({statusCode:403});
   expect(tesla.enableDrive).not.toHaveBeenCalled();
   expect(tesla.wake).not.toHaveBeenCalled();
 });
 it("surfaces an auth rejection during wake polling without sending unlock",async()=>{
   const {ApiError}=await import("../src/utils/errors.js");
   const {config}=await import("../src/config/env.js");
   const previous=config.wakePollIntervalMs;
   config.wakePollIntervalMs=1;
   try {
     tesla.getState.mockResolvedValueOnce({onlineStatus:"ASLEEP"}).mockRejectedValueOnce(new ApiError(502,"auth_expired_or_invalid","private text",{teslaStatus:403}));
     await expect(runCommand(p)).rejects.toMatchObject({reason:"auth_expired_or_invalid",message:expect.stringContaining("Tesla HTTP 403")});
     expect(tesla.wake).toHaveBeenCalledTimes(1);
     expect(tesla.unlock).not.toHaveBeenCalled();
     expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"FAIL",errorReason:"auth_expired_or_invalid",teslaStatus:403}});
   } finally {config.wakePollIntervalMs=previous;}
 });
 it("continues polling expected asleep responses then sends the requested command once",async()=>{
   const {ApiError}=await import("../src/utils/errors.js");
   const {config}=await import("../src/config/env.js");
   const previous=config.wakePollIntervalMs;
   config.wakePollIntervalMs=1;
   try {
     tesla.getState.mockResolvedValueOnce({onlineStatus:"ASLEEP"}).mockRejectedValueOnce(new ApiError(502,"vehicle_asleep_or_offline","still asleep",{teslaStatus:408})).mockResolvedValueOnce({onlineStatus:"AWAKE"});
     await expect(runCommand(p)).resolves.toMatchObject({result:"SUCCESS"});
     expect(tesla.wake).toHaveBeenCalledTimes(1);
     expect(tesla.unlock).toHaveBeenCalledTimes(1);
   } finally {config.wakePollIntervalMs=previous;}
 });
 it("timeout is not retried; pending reservation remains",async()=>{
   tesla.unlock.mockRejectedValue(new Error("timeout"));
   await expect(runCommand(p)).rejects.toMatchObject({statusCode:409});
   expect(tesla.unlock).toHaveBeenCalledTimes(1);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"PENDING",errorReason:"unknown",teslaStatus:null}});
 });
});

describe("Ready with actual Tesla response parsing",()=>{
 async function client(locked:boolean, responses:unknown[], useProxy=false) {
   const {TeslaApi}=await import("../src/tesla/teslaApi.js");
   const get=vi.fn().mockResolvedValue({data:{response:{state:"online",vehicle_state:{locked}}}});
   const post=vi.fn();
   responses.forEach(data=>post.mockResolvedValueOnce({status:200,data}));
   const fleetPost=useProxy?vi.fn():post;
   const t=new TeslaApi({get,post:fleetPost} as any,useProxy?{post} as any:null,"test-vin","test-token");
   if(useProxy)t.commandMode="command_protocol_proxy";
   return {t,post,fleetPost,get};
 }
 const success={response:{result:true,reason:""}};
 const refusal=(reason:string)=>({response:{result:false,reason}});
 it("an already unlocked vehicle needs only the drive step and a fresh authorization check",async()=>{
   const {t,post}=await client(false,[success]);
   const check=vi.fn().mockResolvedValue(undefined);
   await expect(runCommand({...p,command:"ready-vehicle",tesla:t,beforeDispatch:check})).resolves.toMatchObject({result:"SUCCESS"});
   expect(post).toHaveBeenCalledTimes(1);
   expect(post.mock.calls[0][0]).toContain("/command/remote_start_drive");
   expect(check).toHaveBeenCalledTimes(1);
 });
 it("continues after an already-unlocked refusal only if a fresh state read verifies it",async()=>{
   const {t,post,get}=await client(true,[refusal("already_unlocked"),success]);
   get.mockResolvedValueOnce({data:{response:{state:"online",vehicle_state:{locked:true}}}})
      .mockResolvedValueOnce({data:{response:{state:"online",vehicle_state:{locked:false}}}});
   const check=vi.fn().mockResolvedValue(undefined);
   await expect(runCommand({...p,command:"ready-vehicle",tesla:t,beforeDispatch:check})).resolves.toMatchObject({result:"SUCCESS"});
   expect(get).toHaveBeenCalledTimes(2);
   expect(post.mock.calls.map(args=>args[0])).toEqual([
     "/api/1/vehicles/123/command/door_unlock", "/api/1/vehicles/123/command/remote_start_drive",
   ]);
   expect(check).toHaveBeenCalledTimes(2);
 });
 it("does not enable drive when an already-unlocked refusal disagrees with live state",async()=>{
   const {t,post,get}=await client(true,[refusal("already_unlocked")]);
   await expect(runCommand({...p,command:"ready-vehicle",tesla:t})).rejects.toMatchObject({reason:"command_denied"});
   expect(get).toHaveBeenCalledTimes(2);
   expect(post).toHaveBeenCalledTimes(1);
 });
 it("a locked vehicle still unlocks then enables drive",async()=>{
   const {t,post}=await client(true,[success,success]);
   await expect(runCommand({...p,command:"ready-vehicle",tesla:t})).resolves.toMatchObject({result:"SUCCESS"});
   expect(post.mock.calls.map(args=>args[0])).toEqual([
     "/api/1/vehicles/123/command/door_unlock",
     "/api/1/vehicles/123/command/remote_start_drive",
   ]);
 });
 it("an explicit HTTP 200 unlock refusal stops Ready, releases the reservation, and preserves safe detail",async()=>{
   const {t,post}=await client(true,[refusal("mobile_access_disabled")]);
   await expect(runCommand({...p,command:"ready-vehicle",tesla:t})).rejects.toMatchObject({reason:"command_denied",message:expect.stringContaining("Mobile Access is disabled")});
   expect(post).toHaveBeenCalledTimes(1);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"FAIL",errorReason:"mobile_access_disabled",teslaStatus:200,errorMessage:expect.stringContaining("unlock did not complete")}});
 });
 it("reports the exact failing Ready step after a confirmed unlock",async()=>{
   const {t,post}=await client(true,[success,refusal("keyless_driving_disabled")]);
   await expect(runCommand({...p,command:"ready-vehicle",tesla:t})).rejects.toMatchObject({reason:"command_denied",message:expect.stringContaining("Tesla acknowledged unlock, but enable-drive did not complete")});
   expect(post).toHaveBeenCalledTimes(2);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"FAIL",errorReason:"keyless_driving_disabled",teslaStatus:200,errorMessage:expect.stringContaining("keyless driving is not enabled")}});
 });
 it.each([
   refusal("timeout"), refusal("car could not execute command: timeout"), refusal(""), refusal("new unknown reason"),
   {}, {response:{result:"false",reason:"command denied"}}, {error:"failure",response:{result:true}},
 ])("does not release an unconfirmed HTTP 200: %j",async(response)=>{
   const {t,post}=await client(true,[response]);
   await expect(runCommand({...p,command:"ready-vehicle",tesla:t})).rejects.toMatchObject({reason:"command_rejected",message:expect.stringContaining("unconfirmed")});
   expect(post).toHaveBeenCalledTimes(1);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"PENDING",errorReason:"command_rejected",teslaStatus:200,errorMessage:expect.stringContaining("outcome is unconfirmed")}});
 });
 it("handles a confirmed refusal via proxy without changing routing or replaying",async()=>{
   const {t,post,fleetPost}=await client(false,[refusal("car could not execute command: vehicle must be parked")],true);
   await expect(runCommand({...p,command:"ready-vehicle",tesla:t})).rejects.toMatchObject({reason:"command_denied",message:expect.stringContaining("already unlocked")});
   expect(post).toHaveBeenCalledTimes(1);
   expect(fleetPost).not.toHaveBeenCalled();
   expect(m.vehicleUpdate).not.toHaveBeenCalled();
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"FAIL",errorReason:"vehicle_not_parked",teslaStatus:200,errorMessage:expect.any(String)}});
 });
 it("learns only explicit VCP refusal from direct REST without replaying",async()=>{
   const {t,post}=await client(true,[refusal("unsigned_cmds_hardlocked")]);
   await expect(runCommand({...p,tesla:t})).rejects.toMatchObject({reason:"command_denied",message:expect.stringContaining("requirement has been saved")});
   expect(post).toHaveBeenCalledTimes(1);
   expect(m.vehicleUpdate).toHaveBeenCalledTimes(1);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"FAIL",errorReason:"vcp_required",teslaStatus:200,errorMessage:expect.any(String)}});
 });
 it("keeps a confirmed-unlock/uncertain-drive Ready pending without retry",async()=>{
   const {t,post}=await client(true,[success,refusal("no response")]);
   await expect(runCommand({...p,command:"ready-vehicle",tesla:t})).rejects.toMatchObject({reason:"command_rejected",message:expect.stringContaining("Tesla acknowledged unlock")});
   expect(post).toHaveBeenCalledTimes(2);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{result:"PENDING",errorReason:"command_rejected",teslaStatus:200,errorMessage:expect.stringContaining("outcome is unconfirmed")}});
 });
});
