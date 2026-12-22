import { describe,it,expect,vi,beforeEach } from "vitest";
const m=vi.hoisted(()=>({create:vi.fn(),findUnique:vi.fn(),update:vi.fn()}));
vi.mock("../src/db/prisma.js",()=>({prisma:{commandLog:m}}));
process.env.DATABASE_URL="postgresql://test:test@localhost:5432/test";
process.env.TESLA_BASE_URL="https://fleet-api.prd.na.vn.cloud.tesla.com";
const {runCommand}=await import("../src/services/commandService.js");
const tesla={getState:vi.fn(),wake:vi.fn(),lock:vi.fn(),unlock:vi.fn(),enableDrive:vi.fn()};
const p={vehicleId:"123",teslaVehicleId:"123",requestId:"test-id",command:"unlock" as const,triggeredBy:"owner",tesla:tesla as any};
beforeEach(()=>{
 vi.resetAllMocks();m.create.mockResolvedValue({id:"reservation"});m.update.mockResolvedValue({});
 tesla.getState.mockResolvedValue({onlineStatus:"AWAKE"});tesla.unlock.mockResolvedValue({teslaStatus:200});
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
   await expect(runCommand(p)).rejects.toMatchObject({statusCode:409});
   expect(tesla.unlock).not.toHaveBeenCalled();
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
 it("timeout is not retried; pending reservation remains",async()=>{
   tesla.unlock.mockRejectedValue(new Error("timeout"));
   await expect(runCommand(p)).rejects.toMatchObject({statusCode:409});
   expect(tesla.unlock).toHaveBeenCalledTimes(1);
   expect(m.update).toHaveBeenCalledWith({where:{id:"reservation"},data:{errorReason:"unknown"}});
 });
});
