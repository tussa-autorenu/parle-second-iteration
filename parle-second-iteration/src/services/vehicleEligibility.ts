import { config } from "../config/env.js";
import type { TeslaVehicleSummary } from "./teslaAccountService.js";

// The VIN filter is optional; the caller must use Tesla's live per-user inventory.
export function isEligibleVehicle(v: TeslaVehicleSummary): boolean {
  return typeof v.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/i.test(v.vin)
    && typeof v.id === "string" && /^\d+$/.test(v.id)
    && (config.allowedVins.size === 0 || config.allowedVins.has(v.vin.toUpperCase()));
}
