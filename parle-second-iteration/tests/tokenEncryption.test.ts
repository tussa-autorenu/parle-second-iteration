import {expect,it} from "vitest";
import {sealToken,openToken} from "../src/services/tokenEncryption.js";
process.env.PARLE_TOKEN_ENCRYPTION_KEY=Buffer.alloc(32,5).toString("base64");
it("encrypts per-user and purpose, rejects plaintext and copied ciphertext",()=>{
 const encrypted=sealToken("test-token","user1","access");
 expect(encrypted).not.toContain("test-token");expect(openToken(encrypted,"user1","access")).toBe("test-token");
 expect(()=>openToken(encrypted,"user2","access")).toThrow();
 expect(()=>openToken(encrypted,"user1","refresh")).toThrow();
 expect(()=>openToken("legacy-token","user1","access")).toThrow();
});
