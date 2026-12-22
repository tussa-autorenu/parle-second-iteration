import type { ErrorReason } from "../utils/errors.js";

// Only explicit, understood vehicle refusals release an in-flight reservation.
// A false result with a timeout/unknown reason or a malformed envelope is not
// evidence that the physical command was never executed.
const refusals = {
  vcp_required: { reason: "vcp_required", message: "Tesla requires signed vehicle commands." },
  mobile_access_disabled: { reason: "mobile_access_disabled", message: "Mobile Access is disabled in the vehicle." },
  vehicle_in_service: { reason: "vehicle_in_service", message: "The vehicle is in service mode." },
  tesla_pairing_required: { reason: "tesla_pairing_required", message: "The Parle virtual key is not paired with the vehicle." },
  keyless_driving_disabled: { reason: "command_rejected", message: "Tesla refused remote drive because keyless driving is not enabled." },
  vehicle_not_parked: { reason: "command_rejected", message: "Tesla requires the vehicle to be parked." },
  pin_to_drive: { reason: "command_rejected", message: "Tesla refused the command due to PIN to Drive." },
  already_unlocked: { reason: "command_rejected", message: "Tesla reports that the vehicle is already unlocked." },
  already_locked: { reason: "command_rejected", message: "Tesla reports that the vehicle is already locked." },
  unsupported_command: { reason: "command_rejected", message: "Tesla does not support this command on this vehicle." },
  command_not_allowed: { reason: "command_rejected", message: "Tesla refused this command in the current vehicle state." },
  vehicle_refused_command: { reason: "command_rejected", message: "The vehicle explicitly refused to execute the command." },
} as const satisfies Record<string, { reason: ErrorReason; message: string }>;

export type RefusalCode = keyof typeof refusals;
export function getCommandRefusal(code: unknown) {
  if (typeof code !== "string" || !Object.hasOwn(refusals, code)) return null;
  return { code: code as RefusalCode, ...refusals[code as RefusalCode] };
}

type Outcome = { kind: "confirmed" } |
  { kind: "refused"; refusal: NonNullable<ReturnType<typeof getCommandRefusal>> } |
  { kind: "uncertain"; confirmation: "missing_result" | "contradictory_result" | "unclassified_false" };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function classifyCommandResponse(body: unknown): Outcome {
  const data = record(body);
  const response = record(data.response);
  if (response.result === true) {
    return data.error || data.error_description || response.reason
      ? { kind: "uncertain", confirmation: "contradictory_result" }
      : { kind: "confirmed" };
  }
  if (response.result !== false) return { kind: "uncertain", confirmation: "missing_result" };
  const raw = [response.reason, response.message, data.error, data.error_description]
    .filter((value): value is string => typeof value === "string").join(" ").trim().toLowerCase();
  const normalized = raw.replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  // Even explicit false values may be returned by a proxy after a lost reply.
  if (/time.?out|timed out|no response|no reply|offline|not online|not awake|not respond|could not wake|unavailable|network|delivery|unknown|unconfirmed|uncertain|connection|no confirmation/.test(normalized)) {
    return { kind: "uncertain", confirmation: "unclassified_false" };
  }
  let code: RefusalCode | undefined;
  if (/vehicle command protocol|unsigned command|unsigned cmds hardlock(?:ed)?|unsigned cmds hardcoded/.test(normalized)) code = "vcp_required";
  else if (/mobile access (?:is )?(?:disabled|off|not enabled)/.test(normalized)) code = "mobile_access_disabled";
  else if (/vehicle (?:is )?(?:currently )?in service|service mode/.test(normalized)) code = "vehicle_in_service";
  else if (/pairing required|(?:key|vehicle) (?:is )?not paired|key not provisioned/.test(normalized)) code = "tesla_pairing_required";
  else if (/keyless driving (?:is )?(?:disabled|not enabled)|remote start (?:is )?(?:disabled|not enabled)/.test(normalized)) code = "keyless_driving_disabled";
  else if (/not parked|not in park|vehicle must be (?:in park|parked)/.test(normalized)) code = "vehicle_not_parked";
  else if (/pin to drive/.test(normalized)) code = "pin_to_drive";
  else if (/^(?:vehicle (?:is )?)?already unlocked$/.test(normalized)) code = "already_unlocked";
  else if (/^(?:vehicle (?:is )?)?already locked$/.test(normalized)) code = "already_locked";
  else if (/unsupported command|command (?:is )?(?:not supported|unsupported)|not supported on this vehicle/.test(normalized)) code = "unsupported_command";
  else if (/command (?:is )?(?:not allowed|denied|rejected)|invalid command/.test(normalized)) code = "command_not_allowed";
  else if (/^(?:car|vehicle) could not execute command: .+/.test(normalized)) code = "vehicle_refused_command";
  return code
    ? { kind: "refused", refusal: getCommandRefusal(code)! }
    : { kind: "uncertain", confirmation: "unclassified_false" };
}
