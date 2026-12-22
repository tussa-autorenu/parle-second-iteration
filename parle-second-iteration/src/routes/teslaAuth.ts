import type { FastifyInstance } from "fastify";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import axios from "axios";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { config } from "../config/env.js";
import { getTeslaLinkStatus } from "../services/teslaAccountService.js";
import { ApiError } from "../utils/errors.js";
import { sealToken,openToken } from "../services/tokenEncryption.js";
import { ok } from "../utils/http.js";

const nonce = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const authorizationCode = z.string().min(1).max(4096);
// Store a hash bound to the verified Supabase session, not a user-supplied ID.
export function oauthStateKey(userId:string, sessionId:string, state:string) {
  return createHash("sha256").update(JSON.stringify([userId, sessionId, state])).digest("hex");
}
function frontendReturn() {
  if (!config.frontendUrl) throw new ApiError(500,"server_misconfigured","Test frontend is not configured.");
  const url=new URL(config.frontendUrl);
  url.search=""; url.hash="";
  return url;
}
function invalidState() { return new ApiError(400,"bad_request","Invalid or expired connection attempt. Start again."); }
function assertOauthConfig() {
  if (!process.env.TESLA_CLIENT_ID || !process.env.TESLA_CLIENT_SECRET ||
      !process.env.TESLA_AUTH_URL || !process.env.TESLA_TOKEN_URL || !process.env.TESLA_REDIRECT_URI) {
    throw new ApiError(500,"server_misconfigured","Tesla OAuth is not configured.");
  }
}
export async function teslaAuthRoutes(app: FastifyInstance) {
  app.post("/auth/tesla/start", async (req,reply) => {
    assertOauthConfig();
    frontendReturn();
    const userId=req.triggeredBy!, sessionId=req.sessionId!;
    const state=randomBytes(32).toString("base64url");
    const verifier=randomBytes(32).toString("base64url");
    const challenge=createHash("sha256").update(verifier).digest("base64url");
    await prisma.teslaOAuthSession.deleteMany({where:{userId,expiresAt:{lt:new Date()}}});
    await prisma.teslaOAuthSession.create({data:{state:oauthStateKey(userId,sessionId,state),verifier:sealToken(verifier,userId,"pkce"),userId,expiresAt:new Date(Date.now()+10*60*1000)}});
    const target=new URL(process.env.TESLA_AUTH_URL!);
    target.search=new URLSearchParams({
      client_id:process.env.TESLA_CLIENT_ID!,redirect_uri:process.env.TESLA_REDIRECT_URI!,
      response_type:"code",scope:"openid offline_access vehicle_device_data vehicle_cmds",require_requested_scopes:"true",
      state,code_challenge:challenge,code_challenge_method:"S256",
    }).toString();
    return ok(reply,{authorizationUrl:target.toString()});
  });
  // Public OAuth response: NO token exchange and NO account write. The code is
  // forwarded in a URL fragment to our fixed frontend, then completed via an
  // authenticated POST by the same verified Supabase session.
  app.get<{Querystring:{code?:string;state?:string;error?:string}}>("/auth/tesla/callback",async(req,reply)=>{
    const target=frontendReturn();
    const code=authorizationCode.safeParse(req.query.code);
    const state=nonce.safeParse(req.query.state);
    if(req.query.error || !code.success || !state.success) {
      target.searchParams.set("linked","0");
    } else {
      target.hash=new URLSearchParams({tesla_code:code.data,tesla_state:state.data}).toString();
    }
    return reply.redirect(target.toString());
  });
  app.post("/auth/tesla/complete",async(req,reply)=>{
    assertOauthConfig();
    const {code,state}=z.object({code:authorizationCode,state:nonce}).strict().parse(req.body);
    const userId=req.triggeredBy!, sessionId=req.sessionId!;
    const key=oauthStateKey(userId,sessionId,state);
    const session=await prisma.teslaOAuthSession.findUnique({where:{state:key}});
    if(!session || session.userId!==userId || session.expiresAt<=new Date()) throw invalidState();
    // Atomic single-use state consumption; racing requests cannot both redeem.
    const claimed=await prisma.teslaOAuthSession.deleteMany({where:{state:key,userId,expiresAt:{gt:new Date()}}});
    if(claimed.count!==1) throw invalidState();
    try {
      const params=new URLSearchParams({
        grant_type:"authorization_code",client_id:process.env.TESLA_CLIENT_ID!,
        client_secret:process.env.TESLA_CLIENT_SECRET!,redirect_uri:process.env.TESLA_REDIRECT_URI!,
        code,code_verifier:openToken(session.verifier,userId,"pkce"),audience:config.teslaBaseUrl,
      });
      const response=await axios.post(process.env.TESLA_TOKEN_URL!,params,{
        headers:{"Content-Type":"application/x-www-form-urlencoded"},timeout:config.httpTimeoutMs,maxRedirects:0,
      });
      const token=z.object({access_token:z.string().min(1),refresh_token:z.string().min(1),expires_in:z.coerce.number().positive().finite()}).parse(response.data);
      const data={accessToken:sealToken(token.access_token,userId,"access"),refreshToken:sealToken(token.refresh_token,userId,"refresh"),expiresAt:new Date(Date.now()+token.expires_in*1000)};
      await prisma.teslaAccount.upsert({where:{userId},update:{...data,id:randomUUID()},create:{userId,...data}});
      return ok(reply,{linked:true});
    } catch {
      // Never serialize upstream errors, headers, OAuth codes or token bodies.
      return reply.code(502).send({ok:false,error:{reason:"tesla_auth_error",message:"Tesla connection failed. Restart the connection attempt."}});
    }
  });
  app.get("/auth/tesla/status",async(req,reply)=>ok(reply,await getTeslaLinkStatus(req.triggeredBy!)));
  app.post("/auth/tesla/disconnect",async(req,reply)=>{
    const userId=req.triggeredBy!;
    await prisma.teslaOAuthSession.deleteMany({where:{userId}});
    await prisma.teslaAccount.deleteMany({where:{userId}});
    return ok(reply,{disconnected:true});
  });
}
