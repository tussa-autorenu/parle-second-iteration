import { expect,it } from "vitest";
import { allowsCompanyFleetSharing } from "../src/config/companyFleetSharing.js";

it("does not authorize arbitrary vehicle IDs, unrelated VINs or wildcard fleet access",()=>{
  for(const vin of ["*","", "123","5YJ3E1EA0JF000001"]) expect(allowsCompanyFleetSharing(vin)).toBe(false);
});
