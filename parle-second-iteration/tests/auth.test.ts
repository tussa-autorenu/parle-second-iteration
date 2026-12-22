import { describe,it,expect,vi,beforeAll,afterAll,beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
const mock=vi.hoisted(()=>({
 authGet:vi.fn(), ownerGet:vi.fn(), post:vi.fn(), clientCreate:vi.fn(), inventory:vi.fn(), token:vi.fn(),
 sessionCreate:vi.fn(), sessionFind:vi.fn(), sessionDelete:vi.fn(), accountUpsert:vi.fn(),
 accountDelete:vi.fn(), accountFind:vi.fn(), shareCreate:vi.fn(), vehicleFind:vi.fn(), vehicleCreate:vi.fn(), logFind:vi.fn(), runCommand:vi.fn(),
}));
vi.mock("axios",async(importOriginal)=>({...await importOriginal<typeof import("axios")>(),default:{get:mock.authGet,post:mock.post,create:mock.clientCreate}}));
vi.mock("../src/db/prisma.js",()=>({prisma:{
 teslaOAuthSession:{create:mock.sessionCreate,findUnique:mock.sessionFind,deleteMany:mock.sessionDelete},
 teslaAccount:{upsert:mock.accountUpsert,deleteMany:mock.accountDelete,findUnique:mock.accountFind},
 vehicleShareCode:{create:mock.shareCreate},
 vehicle:{findMany:mock.vehicleFind,create:mock.vehicleCreate},
 commandLog:{findMany:mock.logFind},
}}));
vi.mock("../src/services/teslaAccountService.js",()=>({
 getUserAccessToken:mock.token,fetchUserVehicles:mock.inventory,getTeslaLinkStatus:vi.fn().mockResolvedValue({linked:false}),
}));
vi.mock("../src/services/commandService.js",()=>({runCommand:mock.runCommand}));
const A="a0b00000-0000-4000-8000-000000000001",B="a0b00000-0000-4000-8000-000000000002",C="a0b00000-0000-4000-8000-000000000003";
const S="b0b00000-0000-4000-8000-000000000001",S2="b0b00000-0000-4000-8000-000000000002";
const VIN="5YJ3E1EA0JF000001",OTHER="5YJ3E1EA0JF000002";
function jwt(userId:string,sessionId=S){return "e30."+Buffer.from(JSON.stringify({sub:userId,session_id:sessionId,role:"authenticated"})).toString("base64url")+".signature"}
function auth(userId=A,sessionId=S){return {authorization:"Bearer "+jwt(userId,sessionId)}}
let app:FastifyInstance;
let stateRows=new Map<string,any>();
beforeAll(async()=>{
 Object.assign(process.env,{PARLE_TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,42).toString("base64"),NODE_ENV:"production",LOG_LEVEL:"silent",DATABASE_URL:"postgresql://test:test@localhost:5432/test",TESLA_BASE_URL:"https://fleet-api.prd.na.vn.cloud.tesla.com",TESLA_COMMAND_PROXY_URL:"https://proxy.example.test",SUPABASE_URL:"https://test.supabase.co",SUPABASE_ANON_KEY:"test-anon",
 FRONTEND_URL:"https://test.example.com",PARLE_TEST_ALLOWED_USER_IDS:"",PARLE_TEST_ALLOWED_VINS:"",TESLA_AUTH_URL:"https://auth.tesla.com/oauth2/v3/authorize",TESLA_TOKEN_URL:"https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token",TESLA_CLIENT_ID:"test",TESLA_CLIENT_SECRET:"test-secret",TESLA_REDIRECT_URI:"https://backend.example.com/auth/tesla/callback"});
 app=await (await import("../src/app.js")).buildApp(); await app.ready();
});
afterAll(async()=>{await app.close()});
beforeEach(()=>{
 vi.clearAllMocks(); stateRows=new Map();
 mock.ownerGet.mockResolvedValue({status:200});
 mock.authGet.mockImplementation(async(url,opts)=>{
   if (url.endsWith("/drivers")) return mock.ownerGet(url,opts);
   const t=opts.headers.Authorization.split(" ")[1];
   return {data:{id:JSON.parse(Buffer.from(t.split(".")[1],"base64url").toString()).sub}};
 });
 mock.token.mockResolvedValue({ok:true,accountId:"link",accessToken:"per-user-token",expiresAt:new Date(Date.now()+100000),refreshed:false});
 mock.inventory.mockResolvedValue([{id:"123",vin:VIN,displayName:"Test car",state:"online"},{id:"456",vin:OTHER,displayName:"Other",state:"online"}]);
 mock.vehicleFind.mockResolvedValue([{id:"123",teslaVehicleId:"123",vin:VIN}]);
 mock.logFind.mockResolvedValue([]);
 mock.sessionCreate.mockImplementation(async({data})=>{stateRows.set(data.state,data);return data});
 mock.sessionFind.mockImplementation(async({where})=>stateRows.get(where.state));
 mock.sessionDelete.mockImplementation(async({where})=>{if(!where.state)return {count:0};return {count:stateRows.delete(where.state)?1:0}});
 mock.post.mockResolvedValue({data:{access_token:"fake",refresh_token:"fake-refresh",expires_in:3600}});
 mock.accountUpsert.mockResolvedValue({});
 mock.accountFind.mockResolvedValue({id:"link"});
 mock.shareCreate.mockImplementation(async({data})=>data);
});
describe("linked Tesla owner and authorized-driver routes",()=>{
 it.each([["GET","/vehicles"],["GET","/vehicles/123"],["GET","/vehicles/123/status"],["GET","/logs/commands?vehicleId=123"],["GET","/auth/tesla/status"],["POST","/auth/tesla/start"],["POST","/auth/tesla/complete"],["POST","/auth/tesla/disconnect"],["POST","/vehicles/123/wake"],["POST","/vehicles/123/unlock"],["POST","/vehicles/123/lock"],["POST","/vehicles/123/ready"],["POST","/vehicles/123/enable-drive"]])("rejects old key+spoofed ID: %s %s",async(method,url)=>{
   const r=await app.inject({method:method as "GET"|"POST",url,headers:{"x-parle-api-key":"old","x-triggered-by":A}});
   expect(r.statusCode).toBe(401);
   expect(mock.token).not.toHaveBeenCalled();
   expect(mock.post).not.toHaveBeenCalled();
 });
 it("health remains public",async()=>expect((await app.inject("/healthz")).statusCode).toBe(200));
 it("accepts a verified user without a configured tester list",async()=>{
   const r=await app.inject({url:"/vehicles",headers:auth(C)});
   expect(r.statusCode).toBe(200);
   expect(mock.token).toHaveBeenCalledWith(C);
 });
 it("still enforces an explicitly configured optional restriction",async()=>{
   const {config}=await import("../src/config/env.js");
   config.allowedUsers.add(A);config.allowedVins.add(VIN);
   try {
     expect((await app.inject({url:"/vehicles",headers:auth(C)})).statusCode).toBe(403);
     expect((await app.inject({url:"/vehicles",headers:auth(A)})).json().data.map((v:any)=>v.id)).toEqual(["123"]);
     expect((await app.inject({url:"/vehicles/456",headers:auth(A)})).statusCode).toBe(403);
   } finally {config.allowedUsers.clear();config.allowedVins.clear();}
 });
 it("forged header is ignored and malformed vehicle identities excluded",async()=>{
   mock.inventory.mockResolvedValueOnce([{id:"123",vin:VIN},{id:"456",vin:OTHER},{id:"789",vin:"invalid"},{id:"invalid",vin:VIN}]);
   const r=await app.inject({url:"/vehicles",headers:{...auth(A),"x-triggered-by":B}});
   expect(r.statusCode).toBe(200);expect(r.json().data.map((v:any)=>v.id)).toEqual(["123","456"]);
   expect(mock.token).toHaveBeenCalledWith(A);
 });
 it("denies malformed VIN and non-inventory id",async()=>{
   mock.inventory.mockResolvedValue([{id:"123",vin:VIN},{id:"456",vin:"invalid"}]);
   for(const id of ["456","789"])expect((await app.inject({url:"/vehicles/"+id,headers:auth()})).statusCode).toBe(403);
   expect((await app.inject({method:"POST",url:"/vehicles/456/unlock",headers:auth()})).statusCode).toBe(403);
   expect(mock.runCommand).not.toHaveBeenCalled();
 });
 it("denies commands if live Tesla inventory cannot be established",async()=>{
   mock.inventory.mockRejectedValueOnce(new Error("upstream"));
   expect((await app.inject({method:"POST",url:"/vehicles/123/unlock",headers:auth()})).statusCode).toBe(502);
   expect(mock.runCommand).not.toHaveBeenCalled();
 });
 it("denies a vehicle listed only in another user's inventory, even with a spoofed header",async()=>{
   mock.token.mockImplementation(async(userId)=>({ok:true,accessToken:userId===A?"token-a":"token-b",expiresAt:new Date(Date.now()+10000),refreshed:false}));
   mock.inventory.mockImplementation(async(token)=>token==="token-a"?[{id:"123",vin:VIN}]:[{id:"456",vin:OTHER}]);
   for (const [method,url] of [["GET","/vehicles/456"],["GET","/vehicles/456/status"],["GET","/logs/commands?vehicleId=456"],["POST","/vehicles/456/unlock"]]) {
     expect((await app.inject({method:method as "GET"|"POST",url,headers:{...auth(A),"x-triggered-by":B}})).statusCode).toBe(403);
   }
   expect(mock.runCommand).not.toHaveBeenCalled();
   expect(mock.ownerGet).not.toHaveBeenCalled();
 });
 it.each([401,403,404,429,503])("denies owner-issued sharing when Tesla owner check returns %s",async(status)=>{
   mock.ownerGet.mockResolvedValueOnce({status,data:{privateDriverData:"not for frontend"}});
   const r=await app.inject({method:"POST",url:"/share/codes",headers:auth(),payload:{vehicleId:"123",guestEmail:"guest@example.com",minutes:60,allowDrive:true}});
   expect(r.statusCode).toBe(status===401||status===403||status===404?403:502);
   expect(r.json().error).toMatchObject({reason:"owner_verification_failed",message:expect.stringContaining("Tesla HTTP "+status),details:null});
   expect(r.body).not.toContain("privateDriverData");
   expect(mock.runCommand).not.toHaveBeenCalled();
 });
 it("denies new share when owner check is unavailable",async()=>{
   mock.ownerGet.mockRejectedValueOnce(new Error("private upstream error"));
   const r=await app.inject({method:"POST",url:"/share/codes",headers:auth(),payload:{vehicleId:"123",guestEmail:"guest@example.com",minutes:60,allowDrive:true}});
   expect(r.statusCode).toBe(502);
   expect(r.json().error).toMatchObject({reason:"owner_verification_failed",message:expect.stringContaining("No vehicle command was sent")});
   expect(r.body).not.toContain("private upstream error");
   expect(mock.runCommand).not.toHaveBeenCalled();
 });
 it.each(["wake","unlock","lock","ready","enable-drive"])("lets a Tesla-authorized non-owner issue %s using their own token",async(command)=>{
   mock.ownerGet.mockResolvedValue({status:403});
   mock.token.mockImplementation(async(userId)=>({ok:true,accessToken:userId===B?"driver-token":"owner-token",accountId:"link",expiresAt:new Date(Date.now()+100000),refreshed:false}));
   mock.inventory.mockImplementation(async(token)=>token==="driver-token"?[{id:"123",vin:VIN}]:[]);
   mock.runCommand.mockResolvedValue({result:"SUCCESS"});
   const r=await app.inject({method:"POST",url:"/vehicles/123/"+command,headers:{...auth(B),"x-triggered-by":A}});
   expect(r.statusCode).toBe(200);
   expect(r.json().data.role).toBe("linked-account");
   expect(mock.ownerGet).not.toHaveBeenCalled();
   expect(mock.token).toHaveBeenCalledWith(B);
   expect(mock.inventory).toHaveBeenCalledWith("driver-token");
   expect(mock.clientCreate).toHaveBeenCalledWith(expect.objectContaining({baseURL:"https://fleet-api.prd.na.vn.cloud.tesla.com",headers:{Authorization:"Bearer driver-token"}}));
   expect(mock.clientCreate).toHaveBeenCalledWith(expect.objectContaining({baseURL:"https://proxy.example.test",headers:{Authorization:"Bearer driver-token"}}));
   expect(mock.runCommand).toHaveBeenCalledWith(expect.objectContaining({triggeredBy:B,teslaVehicleId:"123",command:command==="ready"?"ready-vehicle":command}));
   expect(mock.runCommand).toHaveBeenCalledTimes(1);
 });
 it.each([null,false,true])("uses stored VCP capability %s rather than a global proxy switch",async(vcpRequired)=>{
   mock.vehicleFind.mockResolvedValue([{id:"123",teslaVehicleId:"123",vin:VIN,vcpRequired}]);
   mock.clientCreate.mockReturnValue({});
   mock.runCommand.mockResolvedValue({result:"SUCCESS"});
   const r=await app.inject({method:"POST",url:"/vehicles/123/unlock",headers:auth(B)});
   expect(r.statusCode).toBe(200);
   expect(mock.runCommand).toHaveBeenCalledWith(expect.objectContaining({
     tesla:expect.objectContaining({commandMode:vcpRequired===true?"command_protocol_proxy":"direct_fleet_rest"}),
   }));
 });
 it("reuses a legacy local vehicle ID, capability and command history",async()=>{
   mock.vehicleFind.mockResolvedValue([{id:"legacy-local",teslaVehicleId:"123",vin:VIN,vcpRequired:true}]);
   mock.clientCreate.mockReturnValue({});
   mock.runCommand.mockResolvedValue({result:"SUCCESS"});
   expect((await app.inject({method:"POST",url:"/vehicles/123/unlock",headers:auth(B)})).statusCode).toBe(200);
   expect(mock.runCommand).toHaveBeenCalledWith(expect.objectContaining({
     vehicleId:"legacy-local",teslaVehicleId:"123",tesla:expect.objectContaining({commandMode:"command_protocol_proxy"}),
   }));
   expect(mock.vehicleCreate).not.toHaveBeenCalled();
   expect((await app.inject({url:"/logs/commands?vehicleId=123",headers:auth(B)})).statusCode).toBe(200);
   expect(mock.logFind).toHaveBeenCalledWith(expect.objectContaining({where:{vehicleId:"legacy-local",triggeredBy:B}}));
 });
 it("fails closed rather than splitting the pending-command gate across duplicate VIN records",async()=>{
   mock.vehicleFind.mockResolvedValue([{id:"123",teslaVehicleId:"123",vin:VIN},{id:"legacy",teslaVehicleId:"123",vin:VIN}]);
   const r=await app.inject({method:"POST",url:"/vehicles/123/unlock",headers:auth(B)});
   expect(r.statusCode).toBe(409);
   expect(mock.runCommand).not.toHaveBeenCalled();
   expect(mock.vehicleCreate).not.toHaveBeenCalled();
 });
 it("lets an explicitly approved fleet manager issue a drive-enabled code for the exact VIN",async()=>{
   const {config}=await import("../src/config/env.js");
   const {managerGrantKey}=await import("../src/config/fleetManagerGrants.js");
   mock.ownerGet.mockResolvedValue({status:403});
   config.fleetManagerGrants.add(managerGrantKey(B,VIN));
   const payload={vehicleId:"123",guestEmail:"guest@example.com",minutes:60,allowDrive:true};
   try {
     const r=await app.inject({method:"POST",url:"/share/codes",headers:auth(B),payload});
     expect(r.statusCode).toBe(201);
     expect(r.json().data).toMatchObject({vehicleId:"123",allowDrive:true});
     expect(mock.shareCreate).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({ownerUserId:B,vehicleId:"123",vin:VIN})}));
     expect(mock.ownerGet).not.toHaveBeenCalled();
     // A different caller cannot inherit Ed's grant, including via a spoofed header.
     expect((await app.inject({method:"POST",url:"/share/codes",headers:{...auth(C),"x-triggered-by":B},payload})).statusCode).toBe(403);
     // The same manager cannot issue for an unapproved VIN.
     expect((await app.inject({method:"POST",url:"/share/codes",headers:auth(B),payload:{...payload,vehicleId:"456"}})).statusCode).toBe(403);
     expect(mock.shareCreate).toHaveBeenCalledTimes(1);
     // Losing current Tesla access still denies delegation despite manager config.
     mock.inventory.mockResolvedValueOnce([]);
     expect((await app.inject({method:"POST",url:"/share/codes",headers:auth(B),payload})).statusCode).toBe(403);
     expect(mock.shareCreate).toHaveBeenCalledTimes(1);
     // This same authorization helper runs on redemption and every guest dispatch.
     const {authorizeOwnerVehicleAction}=await import("../src/services/testVehicleAuthorization.js");
     await expect(authorizeOwnerVehicleAction(B,"123","enable-drive")).resolves.toMatchObject({role:"fleet-manager",tokenUserId:B});
     config.fleetManagerGrants.clear();
     await expect(authorizeOwnerVehicleAction(B,"123","enable-drive")).rejects.toMatchObject({reason:"owner_verification_failed"});
   } finally {config.fleetManagerGrants.clear();}
 });
 it("still requires owner proof to share a vehicle that a driver can control directly",async()=>{
   mock.ownerGet.mockResolvedValue({status:403});
   const r=await app.inject({method:"POST",url:"/share/codes",headers:auth(B),payload:{vehicleId:"123",guestEmail:"guest@example.com",minutes:60,allowDrive:true}});
   expect(r.statusCode).toBe(403);
   expect(mock.ownerGet).toHaveBeenCalledWith(expect.stringContaining(VIN+"/drivers"),expect.objectContaining({headers:{Authorization:"Bearer per-user-token"}}));
   expect(mock.runCommand).not.toHaveBeenCalled();
 });
 it("denies commands when a user's own Tesla connection is absent",async()=>{
   mock.token.mockResolvedValue({ok:false,reason:"not_linked"});
   expect((await app.inject({method:"POST",url:"/vehicles/123/unlock",headers:auth(B)})).statusCode).toBe(401);
   expect(mock.runCommand).not.toHaveBeenCalled();
 });
 it("denies commands if the saved vehicle identity differs from Tesla's inventory",async()=>{
   mock.vehicleFind.mockResolvedValue([{id:"123",teslaVehicleId:"123",vin:OTHER}]);
   expect((await app.inject({method:"POST",url:"/vehicles/123/unlock",headers:auth(B)})).statusCode).toBe(403);
   expect(mock.runCommand).not.toHaveBeenCalled();
 });
 it("scopes logs to the verified user and linked vehicle",async()=>{
   expect((await app.inject({url:"/logs/commands",headers:auth()})).statusCode).toBe(400);
   expect((await app.inject({url:"/logs/commands?vehicleId=789",headers:auth()})).statusCode).toBe(403);
   expect((await app.inject({url:"/logs/commands?vehicleId=123",headers:{...auth(),"x-triggered-by":B}})).statusCode).toBe(200);
   expect(mock.logFind).toHaveBeenCalledWith(expect.objectContaining({where:{vehicleId:"123",triggeredBy:A}}));
 });
 it("binds OAuth state to the same verified user AND session; callback has no token exchange; state single use",async()=>{
   const start=await app.inject({method:"POST",url:"/auth/tesla/start",headers:{...auth(),"x-triggered-by":B}});
   expect(start.statusCode).toBe(200);
   const url=new URL(start.json().data.authorizationUrl);
   expect(url.searchParams.get("code_challenge_method")).toBe("S256");
   const state=url.searchParams.get("state")!,code="fake-code";
   const cb=await app.inject("/auth/tesla/callback?code="+code+"&state="+state);
   expect(cb.statusCode).toBe(302);expect(cb.headers.location).toContain("https://test.example.com/#");
   expect(mock.post).not.toHaveBeenCalled();expect(mock.accountUpsert).not.toHaveBeenCalled();
   for(const headers of [auth(B),auth(A,S2)]) {
     expect((await app.inject({method:"POST",url:"/auth/tesla/complete",headers,payload:{code,state}})).statusCode).toBe(400);
   }
   expect(mock.post).not.toHaveBeenCalled();
   const complete=()=>app.inject({method:"POST",url:"/auth/tesla/complete",headers:auth(),payload:{code,state}});
   expect((await complete()).statusCode).toBe(200);
   expect(mock.accountUpsert).toHaveBeenCalledWith(expect.objectContaining({where:{userId:A},update:expect.objectContaining({accessToken:expect.stringMatching(/^v1\./),refreshToken:expect.stringMatching(/^v1\./)})}));
   expect((await complete()).statusCode).toBe(400);
   expect(mock.post).toHaveBeenCalledTimes(1);
 });
 it("legacy GET OAuth start cannot link an account",async()=>{
   const r=await app.inject("/auth/tesla/start?userId="+B);
   expect(r.statusCode).toBe(401);expect(mock.sessionCreate).not.toHaveBeenCalled();
 });
 it("refuses a verified subject mismatch",async()=>{
   mock.authGet.mockResolvedValueOnce({data:{id:B}});
   expect((await app.inject({url:"/vehicles",headers:auth(A)})).statusCode).toBe(401);
 });
});
