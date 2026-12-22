import { describe, expect, it } from "vitest";
import { managerGrantKey, parseFleetManagerGrants } from "../src/config/fleetManagerGrants.js";
const ID="a0b00000-0000-4000-8000-000000000001";
const VIN="5YJ3E1EA0JF000001";
describe("server-side fleet manager configuration",()=>{
  it("defaults to no manager grants",()=>expect(parseFleetManagerGrants("[]").size).toBe(0));
  it("matches only the exact verified user and explicit valid VINs",()=>{
    const grants=parseFleetManagerGrants(JSON.stringify([{userId:ID,vins:[VIN.toLowerCase()]}]));
    expect(grants.has(managerGrantKey(ID,VIN))).toBe(true);
    expect(grants.has(managerGrantKey(ID,"5YJ3E1EA0JF000002"))).toBe(false);
    expect(grants.has(managerGrantKey("b0b00000-0000-4000-8000-000000000001",VIN))).toBe(false);
  });
  it.each(["*", "{}", "not JSON", JSON.stringify([{userId:ID,vins:["*"]}]), JSON.stringify([{userId:"ed@example.com",vins:[VIN]}]), JSON.stringify([{userId:ID,vins:[VIN],admin:true}])])("rejects invalid or wildcard config %s",raw=>{
    expect(()=>parseFleetManagerGrants(raw)).toThrow("Invalid PARLE_FLEET_MANAGER_GRANTS");
  });
});
