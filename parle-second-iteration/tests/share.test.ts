import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
const m=vi.hoisted(()=>({
  authGet:vi.fn(),ownerCheck:vi.fn(),create:vi.fn(),findFirst:vi.fn(),findMany:vi.fn(),updateMany:vi.fn(),
  grantCreate:vi.fn(),grantFind:vi.fn(),grantList:vi.fn(),grantUpdate:vi.fn(),account:vi.fn(),
  transaction:vi.fn(),run:vi.fn(),state:vi.fn(),refreshHeader:vi.fn(),
}));
vi.mock("axios",async orig=>({...await orig<typeof import("axios")>(),default:{get:m.authGet,create:vi.fn()}}));
vi.mock("../src/db/prisma.js",()=>({prisma:{
  vehicleShareCode:{create:m.create,findFirst:m.findFirst,findMany:m.findMany,updateMany:m.updateMany},
  temporaryVehicleAccess:{create:m.grantCreate,findFirst:m.grantFind,findMany:m.grantList,updateMany:m.grantUpdate},
  teslaAccount:{findUnique:m.account},
  $transaction:m.transaction,
}}));
vi.mock("../src/services/testVehicleAuthorization.js",()=>({authorizeOwnerVehicleAction:m.ownerCheck,authorizeLinkedVehicleAction:vi.fn(),getAuthorizedVehicle:vi.fn(),findLinkedVehicleRecord:vi.fn()}));
vi.mock("../src/services/commandService.js",()=>({runCommand:m.run}));
vi.mock("../src/services/teslaAccountService.js",()=>({getUserAccessToken:vi.fn(),fetchUserVehicles:vi.fn(),getTeslaLinkStatus:vi.fn()}));
vi.mock("../src/clients/teslaClient.js",()=>({createTeslaClient:vi.fn(),createTeslaProxyClient:vi.fn()}));
vi.mock("../src/tesla/teslaApi.js",()=>({TeslaApi:class{getState=m.state;refreshAuthHeader=m.refreshHeader}}));
const OWNER="owner", GUEST="guest", OTHER="other", EMAIL="guest@example.com", VIN="5YJ3E1EA0JF000001", ACCOUNT="connection";
const SESSION="b0b00000-0000-4000-8000-000000000001";
const headers=(id:string)=>({authorization:"Bearer e30."+Buffer.from(JSON.stringify({sub:id,role:"authenticated",session_id:SESSION})).toString("base64url")+".signature"});
let app:FastifyInstance;
let testIp=0;
let codes:any[],grants:any[],accountId:string;
let ownerAuth:any;
function matches(row:any,where:any):boolean {
  for(const [key,value] of Object.entries(where)) {
    if(key==="OR") {if(!(value as any[]).some(w=>matches(row,w))) return false;continue;}
    if(value!==null && typeof value==="object" && !(value instanceof Date)) {
      const v=value as any;
      if(v.startsWith!==undefined && !row[key]?.startsWith(v.startsWith)) return false;
      if(v.gt!==undefined && !(row[key]>v.gt)) return false;
      if(v.lte!==undefined && !(row[key]<=v.lte)) return false;
    } else if(row[key]!==value) return false;
  }
  return true;
}
beforeAll(async()=>{
  Object.assign(process.env,{PARLE_TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,42).toString("base64"),NODE_ENV:"production",LOG_LEVEL:"silent",DATABASE_URL:"postgresql://test:test@localhost:5432/test",TESLA_BASE_URL:"https://fleet-api.prd.na.vn.cloud.tesla.com",SUPABASE_URL:"https://test.supabase.co",SUPABASE_ANON_KEY:"test-anon",
    FRONTEND_URL:"https://test.example.com",PARLE_TEST_ALLOWED_USER_IDS:"",PARLE_TEST_ALLOWED_VINS:"",TESLA_AUTH_URL:"https://auth.tesla.com/oauth2/v3/authorize",TESLA_TOKEN_URL:"https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token",TESLA_CLIENT_ID:"test",TESLA_CLIENT_SECRET:"test-secret",TESLA_REDIRECT_URI:"https://backend.example.com/auth/tesla/callback"});
  app=await (await import("../src/app.js")).buildApp();await app.ready();
});
afterAll(async()=>{await app.close()});
beforeEach(async()=>{
  vi.resetAllMocks();testIp++;codes=[];grants=[];accountId=ACCOUNT;
  ownerAuth={vehicle:{id:"123",vin:VIN,displayName:"Test car"},dbVehicle:{id:"123"},tokenResult:{ok:true,accessToken:"owner-token",accountId:ACCOUNT}};
  const {ApiError}=await import("../src/utils/errors.js");
  m.ownerCheck.mockImplementation(async(user,id)=>{
    if(user!==OWNER || id!=="123") throw new ApiError(403,"access_denied","Not owner.");
    return ownerAuth;
  });
  m.authGet.mockImplementation(async(_url,opts)=>{
    const token=opts.headers.Authorization.split(" ")[1];
    const id=JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString()).sub;
    return {data:{id,email:id+"@example.com",email_confirmed_at:"2026-01-01T00:00:00Z"}};
  });
  m.account.mockImplementation(async({where})=>where.userId===OWNER?{id:accountId}:null);
  m.create.mockImplementation(async({data})=>{const row={...data,isActive:true,createdAt:new Date()};codes.push(row);return row});
  m.findFirst.mockImplementation(async({where})=>codes.find(r=>matches(r,where))??null);
  m.findMany.mockImplementation(async({where})=>codes.filter(r=>matches(r,where)));
  m.updateMany.mockImplementation(async({where,data})=>{const rows=codes.filter(r=>matches(r,where));for(const row of rows)Object.assign(row,data);return {count:rows.length}});
  m.grantCreate.mockImplementation(async({data})=>{const row={...data,revokedAt:null,createdAt:new Date()};grants.push(row);return row});
  m.grantFind.mockImplementation(async({where})=>grants.find(r=>matches(r,where))??null);
  m.grantList.mockImplementation(async({where})=>grants.filter(r=>matches(r,where)));
  m.grantUpdate.mockImplementation(async({where,data})=>{const rows=grants.filter(r=>matches(r,where));for(const row of rows)Object.assign(row,data);return {count:rows.length}});
  m.transaction.mockImplementation(async(fn)=>fn({vehicleShareCode:{updateMany:m.updateMany},temporaryVehicleAccess:{create:m.grantCreate}}));
  m.run.mockImplementation(async(p)=>{await p.beforeDispatch();return {result:"SUCCESS"}});
  m.state.mockResolvedValue({onlineStatus:"AWAKE",batteryPercent:70,lockStatus:"LOCKED",lastLat:1,lastLng:2});
});
const post=(url:string,user:string,payload?:object)=>app.inject({method:"POST",url,remoteAddress:"192.0.2."+testIp,headers:headers(user),payload});
const get=(url:string,user:string)=>app.inject({method:"GET",url,remoteAddress:"192.0.2."+testIp,headers:headers(user)});
async function issue(allowDrive=true) {
  const r=await post("/share/codes",OWNER,{vehicleId:"123",guestEmail:EMAIL,minutes:60,allowDrive});
  expect(r.statusCode).toBe(201);return r.json().data;
}
async function redeem(code:string,user=GUEST) {return post("/share/redeem",user,{code})}
async function setup(allowDrive=true) {
  const invite=await issue(allowDrive);
  const r=await redeem(invite.code);expect(r.statusCode).toBe(201);
  return r.json().data.id;
}
const command=(id:string,user=GUEST,cmd="enable-drive")=>post("/share/access/"+id+"/command",user,{command:cmd,requestId:randomUUID()});
describe("owner-issued sharing",()=>{
  it("auth required and forged identity ignored",async()=>{
    expect((await app.inject({url:"/share/access",headers:{"x-triggered-by":OWNER,"x-parle-api-key":"old"}})).statusCode).toBe(401);
    expect((await app.inject({method:"POST",url:"/share/codes",headers:{...headers(OTHER),"x-triggered-by":OWNER},payload:{vehicleId:"123",guestEmail:EMAIL,minutes:60,allowDrive:true}})).statusCode).toBe(403);
    expect(codes).toHaveLength(0);
  });
  it("stores only a digest and sealed metadata, and limits redemption to the named account",async()=>{
    const invite=await issue();
    expect(invite.code).toMatch(/^[A-F0-9]{4}(?:-[A-F0-9]{4}){4}$/);
    expect(codes[0].code).not.toContain(invite.code.replace(/-/g,""));
    expect((await redeem(invite.code,OTHER)).statusCode).toBe(403);
    expect((await get("/share/access",OTHER)).json().data.invites).toEqual([]);
    expect(JSON.stringify((await get("/share/access",OWNER)).json())).not.toContain(invite.code);
    const results=await Promise.all([redeem(invite.code),redeem(invite.code)]);
    expect(results.map(r=>r.statusCode).sort()).toEqual([201,403]);
    expect(grants).toHaveLength(1);
  });
  it("rejects unconfirmed emails and owner redemption",async()=>{
    const invite=await issue();
    m.authGet.mockResolvedValueOnce({data:{id:GUEST,email:EMAIL,email_confirmed_at:null}});
    expect((await redeem(invite.code)).statusCode).toBe(403);
    m.authGet.mockResolvedValueOnce({data:{id:OWNER,email:EMAIL,email_confirmed_at:"2026-01-01"}});
    expect((await redeem(invite.code,OWNER)).statusCode).toBe(403);
    expect(grants).toHaveLength(0);
  });
  it("allows drive only with owner permission and records the actual guest",async()=>{
    const id=await setup(true);
    expect((await command(id)).statusCode).toBe(200);
    expect(m.run).toHaveBeenCalledWith(expect.objectContaining({triggeredBy:GUEST,command:"enable-drive",teslaVehicleId:"123"}));
    expect(m.ownerCheck).toHaveBeenCalledWith(OWNER,"123","enable-drive");
    expect((await command(id,OTHER)).statusCode).toBe(403);
    expect((await command(id,OWNER)).statusCode).toBe(403);
    expect((await command(id,GUEST,"ready-vehicle")).statusCode).toBe(400);
    expect(m.run).toHaveBeenCalledTimes(1);
  });
  it.each([null,false,true])("shared access selects the same per-vehicle VCP capability %s",async(vcpRequired)=>{
    ownerAuth.dbVehicle.vcpRequired=vcpRequired;
    const {createTeslaProxyClient}=await import("../src/clients/teslaClient.js");
    vi.mocked(createTeslaProxyClient).mockReturnValue({} as any);
    const id=await setup(true);
    expect((await command(id,GUEST,"unlock")).statusCode).toBe(200);
    expect(m.run).toHaveBeenCalledWith(expect.objectContaining({
      tesla:expect.objectContaining({commandMode:vcpRequired===true?"command_protocol_proxy":"direct_fleet_rest"}),
    }));
  });
  it("forwards a refreshed token for the same verified owner connection before dispatch",async()=>{
    const id=await setup(true);
    m.run.mockImplementationOnce(async(p)=>{
      ownerAuth.tokenResult={...ownerAuth.tokenResult,accessToken:"refreshed-owner-token"};
      await p.beforeDispatch();
      return {result:"SUCCESS"};
    });
    expect((await command(id)).statusCode).toBe(200);
    expect(m.refreshHeader).toHaveBeenCalledWith("refreshed-owner-token");
  });
  it("still blocks dispatch if the mapped vehicle record changes",async()=>{
    const id=await setup(true);
    m.run.mockImplementationOnce(async(p)=>{
      ownerAuth={...ownerAuth,dbVehicle:{id:"other-record"}};
      await p.beforeDispatch();
      return {result:"SUCCESS"};
    });
    expect((await command(id)).statusCode).toBe(403);
    expect(m.refreshHeader).not.toHaveBeenCalled();
  });
  it("allows wake and unlock but denies driving when not authorized",async()=>{
    const id=await setup(false);
    expect((await command(id)).statusCode).toBe(403);
    expect(m.run).not.toHaveBeenCalled();
    expect((await command(id,GUEST,"wake")).statusCode).toBe(200);
    expect((await command(id,GUEST,"unlock")).statusCode).toBe(200);
  });
  it("limits status to guest and omits location",async()=>{
    const id=await setup();
    expect((await get("/share/access/"+id+"/status",OTHER)).statusCode).toBe(403);
    const r=await get("/share/access/"+id+"/status",GUEST);
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toEqual({state:"online",batteryLevel:70,isLocked:true});
  });
  it.each(["revoked","expired","old grant","tampered permission","changed account","changed VIN","owner check failed"])("denies %s",async(mode)=>{
    const id=await setup();
    if(mode==="revoked") expect((await post("/share/access/"+id+"/revoke",OWNER)).statusCode).toBe(200);
    if(mode==="expired") grants[0].expiresAt=new Date(Date.now()-1);
    if(mode==="old grant") grants[0].permissions={enableDrive:true};
    if(mode==="tampered permission") grants[0].permissions.v2+="broken";
    if(mode==="changed account") accountId="new";
    if(mode==="changed VIN") ownerAuth.vehicle.vin="5YJ3E1EA0JF000002";
    if(mode==="owner check failed") m.ownerCheck.mockRejectedValue(new (await import("../src/utils/errors.js")).ApiError(403,"access_denied","Not owner"));
    expect((await command(id)).statusCode).toBe(403);
    expect(m.run).not.toHaveBeenCalled();
  });
  it("rate limits repeated code redemption attempts",async()=>{
    for(let i=0;i<10;i++) expect((await redeem("invalid")).statusCode).toBe(403);
    expect((await redeem("invalid")).statusCode).toBe(429);
  });
  it("denies cancelled codes",async()=>{
    const invite=await issue();
    expect((await post("/share/codes/"+invite.id+"/cancel",OTHER)).statusCode).toBe(403);
    expect((await post("/share/codes/"+invite.id+"/cancel",OWNER)).statusCode).toBe(200);
    expect((await redeem(invite.code)).statusCode).toBe(403);
  });
  it("blocks a revocation arriving after initial auth but before dispatch",async()=>{
    const id=await setup();
    m.run.mockImplementationOnce(async(p)=>{grants[0].revokedAt=new Date();await p.beforeDispatch();throw Error("must not reach dispatch")});
    expect((await command(id)).statusCode).toBe(403);
  });
});
