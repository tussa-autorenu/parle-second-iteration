import { describe,it,expect,vi,beforeAll,afterAll,beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
const mock=vi.hoisted(()=>({
 authGet:vi.fn(), post:vi.fn(), inventory:vi.fn(), token:vi.fn(),
 sessionCreate:vi.fn(), sessionFind:vi.fn(), sessionDelete:vi.fn(), accountUpsert:vi.fn(),
 accountDelete:vi.fn(), vehicleFind:vi.fn(), vehicleCreate:vi.fn(), logFind:vi.fn(), runCommand:vi.fn(),
}));
vi.mock("axios",async(importOriginal)=>({...await importOriginal<typeof import("axios")>(),default:{get:mock.authGet,post:mock.post,create:vi.fn()}}));
vi.mock("../src/db/prisma.js",()=>({prisma:{
 teslaOAuthSession:{create:mock.sessionCreate,findUnique:mock.sessionFind,deleteMany:mock.sessionDelete},
 teslaAccount:{upsert:mock.accountUpsert,deleteMany:mock.accountDelete},
 vehicle:{findFirst:mock.vehicleFind,create:mock.vehicleCreate},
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
 Object.assign(process.env,{PARLE_TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,42).toString("base64"),NODE_ENV:"test",LOG_LEVEL:"silent",DATABASE_URL:"postgresql://test:test@localhost:5432/test",TESLA_BASE_URL:"https://fleet-api.prd.na.vn.cloud.tesla.com",SUPABASE_URL:"https://test.supabase.co",SUPABASE_ANON_KEY:"test-anon",
 FRONTEND_URL:"https://test.example.com",PARLE_TEST_ALLOWED_USER_IDS:A+","+B,PARLE_TEST_ALLOWED_VINS:VIN,TESLA_AUTH_URL:"https://auth.tesla.com/oauth2/v3/authorize",TESLA_TOKEN_URL:"https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token",TESLA_CLIENT_ID:"test",TESLA_CLIENT_SECRET:"test-secret",TESLA_REDIRECT_URI:"https://backend.example.com/auth/tesla/callback"});
 app=await (await import("../src/app.js")).buildApp(); await app.ready();
});
afterAll(async()=>{await app.close()});
beforeEach(()=>{
 vi.clearAllMocks(); stateRows=new Map();
 mock.authGet.mockImplementation(async(_url,opts)=>{
   const t=opts.headers.Authorization.split(" ")[1];
   return {data:{id:JSON.parse(Buffer.from(t.split(".")[1],"base64url").toString()).sub}};
 });
 mock.token.mockResolvedValue({ok:true,accessToken:"per-user-token",expiresAt:new Date(Date.now()+100000),refreshed:false});
 mock.inventory.mockResolvedValue([{id:"123",vin:VIN,displayName:"Test car",state:"online"},{id:"456",vin:OTHER,displayName:"Other",state:"online"}]);
 mock.vehicleFind.mockResolvedValue({id:"123",vin:VIN});
 mock.logFind.mockResolvedValue([]);
 mock.sessionCreate.mockImplementation(async({data})=>{stateRows.set(data.state,data);return data});
 mock.sessionFind.mockImplementation(async({where})=>stateRows.get(where.state));
 mock.sessionDelete.mockImplementation(async({where})=>{if(!where.state)return {count:0};return {count:stateRows.delete(where.state)?1:0}});
 mock.post.mockResolvedValue({data:{access_token:"fake",refresh_token:"fake-refresh",expires_in:3600}});
 mock.accountUpsert.mockResolvedValue({});
});
describe("secure owner test routes",()=>{
 it.each([["GET","/vehicles"],["GET","/vehicles/123"],["GET","/vehicles/123/status"],["GET","/logs/commands?vehicleId=123"],["GET","/auth/tesla/status"],["POST","/auth/tesla/start"],["POST","/auth/tesla/complete"],["POST","/auth/tesla/disconnect"],["POST","/vehicles/123/wake"],["POST","/vehicles/123/unlock"],["POST","/vehicles/123/lock"],["POST","/vehicles/123/ready"],["POST","/vehicles/123/enable-drive"]])("rejects old key+spoofed ID: %s %s",async(method,url)=>{
   const r=await app.inject({method:method as "GET"|"POST",url,headers:{"x-parle-api-key":"old","x-triggered-by":A}});
   expect(r.statusCode).toBe(401);
   expect(mock.token).not.toHaveBeenCalled();
   expect(mock.post).not.toHaveBeenCalled();
 });
 it("health remains public",async()=>expect((await app.inject("/healthz")).statusCode).toBe(200));
 it("denies non-invited verified user",async()=>expect((await app.inject({url:"/vehicles",headers:auth(C)})).statusCode).toBe(403));
 it("forged header is ignored and unapproved VIN excluded",async()=>{
   const r=await app.inject({url:"/vehicles",headers:{...auth(A),"x-triggered-by":B}});
   expect(r.statusCode).toBe(200);expect(r.json().data.map((v:any)=>v.id)).toEqual(["123"]);
   expect(mock.token).toHaveBeenCalledWith(A);
 });
 it("denies unapproved VIN and non-inventory id",async()=>{
   for(const id of ["456","789"])expect((await app.inject({url:"/vehicles/"+id,headers:auth()})).statusCode).toBe(403);
   expect((await app.inject({method:"POST",url:"/vehicles/456/unlock",headers:auth()})).statusCode).toBe(403);
   expect(mock.runCommand).not.toHaveBeenCalled();
 });
 it("denies commands if Tesla ownership cannot be established",async()=>{
   mock.inventory.mockRejectedValueOnce(new Error("upstream"));
   expect((await app.inject({method:"POST",url:"/vehicles/123/unlock",headers:auth()})).statusCode).toBe(502);
   expect(mock.runCommand).not.toHaveBeenCalled();
 });
 it("scopes logs to the verified user and approved vehicle",async()=>{
   expect((await app.inject({url:"/logs/commands",headers:auth()})).statusCode).toBe(400);
   expect((await app.inject({url:"/logs/commands?vehicleId=456",headers:auth()})).statusCode).toBe(403);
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
