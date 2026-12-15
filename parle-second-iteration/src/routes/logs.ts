import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { getAuthorizedVehicle } from "../services/testVehicleAuthorization.js";
import { ok } from "../utils/http.js";
export async function logsRoutes(app:FastifyInstance) {
  app.get("/logs/commands",async(req,reply)=>{
    const q=z.object({vehicleId:z.string().regex(/^\d+$/),limit:z.coerce.number().int().min(1).max(100).default(50)}).strict().parse(req.query);
    const {vehicle}=await getAuthorizedVehicle(req.triggeredBy!,q.vehicleId);
    const mapped=await prisma.vehicle.findFirst({where:{id:vehicle.id,teslaVehicleId:vehicle.id,vin:vehicle.vin}});
    if(!mapped) return ok(reply,{logs:[]});
    const logs=await prisma.commandLog.findMany({
      where:{vehicleId:mapped.id,triggeredBy:req.triggeredBy!},
      select:{id:true,vehicleId:true,command:true,result:true,errorReason:true,teslaStatus:true,createdAt:true},
      orderBy:{createdAt:"desc"},take:q.limit,
    });
    return ok(reply,{logs});
  });
}
