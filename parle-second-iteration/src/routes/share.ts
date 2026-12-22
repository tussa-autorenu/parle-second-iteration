import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ok } from "../utils/http.js";
import { durations, createShare, redeemShare, listSharing, cancelInvite, revokeShare, sharedStatus, sharedCommand } from "../services/shareService.js";
const idSchema=z.object({id:z.string().uuid()}).strict();
export async function shareRoutes(app:FastifyInstance) {
  app.get("/share/access",async(req,reply)=>ok(reply,await listSharing(req.triggeredBy!)));
  app.post("/share/codes",async(req,reply)=>{
    const input=z.object({vehicleId:z.string().regex(/^\d{1,64}$/),guestEmail:z.string().trim().email().max(254),
      minutes:z.number().int().refine(n=>(durations as readonly number[]).includes(n)),allowDrive:z.boolean()}).strict().parse(req.body);
    return ok(reply,await createShare(req.triggeredBy!,input),201);
  });
  app.post("/share/redeem",{config:{rateLimit:{max:10,timeWindow:"1 minute"}}},async(req,reply)=>{
    const {code}=z.object({code:z.string().min(1).max(100)}).strict().parse(req.body);
    return ok(reply,await redeemShare(req.triggeredBy!,req.verifiedEmail,code),201);
  });
  app.post("/share/codes/:id/cancel",async(req,reply)=>{
    await cancelInvite(req.triggeredBy!,idSchema.parse(req.params).id);
    return ok(reply,{cancelled:true});
  });
  app.post("/share/access/:id/revoke",async(req,reply)=>{
    await revokeShare(req.triggeredBy!,idSchema.parse(req.params).id);
    return ok(reply,{revoked:true});
  });
  app.get("/share/access/:id/status",async(req,reply)=>ok(reply,await sharedStatus(req.triggeredBy!,idSchema.parse(req.params).id)));
  app.post("/share/access/:id/command",async(req,reply)=>{
    const {command,requestId}=z.object({command:z.enum(["wake","lock","unlock","enable-drive"]),requestId:z.string().uuid()}).strict().parse(req.body);
    return ok(reply,await sharedCommand(req.triggeredBy!,idSchema.parse(req.params).id,command,requestId));
  });
}
