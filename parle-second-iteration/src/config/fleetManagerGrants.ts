import { z } from "zod";

const grantsSchema=z.array(z.object({
  userId:z.string().uuid(),
  vins:z.array(z.string().regex(/^[A-HJ-NPR-Z0-9]{17}$/i)).min(1),
}).strict());

export function managerGrantKey(userId:string,vin:string):string {
  return userId.toLowerCase()+":"+vin.toUpperCase();
}

/**
 * Server-side, owner-approved delegation of Parle guest-code authority.
 * Never read a manager role or VIN allowlist from browser headers or body.
 * Each entry grants code issuance (including optional drive permission) only
 * for its explicitly approved vehicles, and still requires live Tesla access.
 */
export function parseFleetManagerGrants(raw:string):Set<string> {
  try {
    const entries=grantsSchema.parse(JSON.parse(raw));
    return new Set(entries.flatMap(entry=>entry.vins.map(vin=>managerGrantKey(entry.userId,vin))));
  } catch {
    // Never echo runtime settings in logs.
    throw new Error("Invalid PARLE_FLEET_MANAGER_GRANTS: expected a JSON array of userId and explicit VINs.");
  }
}
