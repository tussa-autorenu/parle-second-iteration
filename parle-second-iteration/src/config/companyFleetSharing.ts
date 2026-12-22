import { createHash } from "node:crypto";

// AutoRenu's explicitly approved six company fleet vehicles. The company
// authorizes its current Tesla-linked drivers to issue temporary guest codes
// for these vehicles. Keep this registry server-side and reviewed; adding an
// arbitrary vehicle to live inventory or the database does not grant sharing.
// Store digests rather than raw VINs in source control.
const companyFleetVinDigests = new Set([
  "eb4a756fb3ec902f0e498227aa8cdfe7ca8bf815a3ee729d1795b5eff0b84e72",
  "a23121552d33c857a09906f2ff965add22c2feacc181678ae6ec45efa648f92e",
  "81054d32825e3def07c239a3202307eb6d9a27199908c8199d832e268ea19586",
  "9fc6f3e868532b527b10e5b439eb215206f3b02f72fa02c4d0cfd40e85aaf93c",
  "46d73931603c728fa9f461130efdc92768494e3414a76bfcef2627231f6a83f5",
  "eb5348d5add242b88fa81af854be618c610cfeec1c158d72575bba4cdbd36dfc",
]);

export function allowsCompanyFleetSharing(vin:string):boolean {
  if(!/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin)) return false;
  const digest=createHash("sha256").update("parle-company-fleet-sharing:"+vin.toUpperCase()).digest("hex");
  return companyFleetVinDigests.has(digest);
}
