import {expect,it} from "vitest";
import {sealToken,openToken,tokenEncryptionKey} from "../src/services/tokenEncryption.js";
process.env.PARLE_TOKEN_ENCRYPTION_KEY=Buffer.alloc(32,5).toString("base64");
it("encrypts per-user and purpose, rejects plaintext and copied ciphertext",()=>{
 const encrypted=sealToken("test-token","user1","access");
 expect(encrypted).not.toContain("test-token");expect(openToken(encrypted,"user1","access")).toBe("test-token");
 expect(()=>openToken(encrypted,"user2","access")).toThrow();
 expect(()=>openToken(encrypted,"user1","refresh")).toThrow();
 expect(()=>openToken("legacy-token","user1","access")).toThrow();
});

it("uses the already-rotated internal key when no dedicated encryption key is set",()=>{
 const prev=process.env.PARLE_TOKEN_ENCRYPTION_KEY;
 const prior=process.env.PARLE_API_KEY;
 try {
   delete process.env.PARLE_TOKEN_ENCRYPTION_KEY;
   process.env.PARLE_API_KEY="12".repeat(32);
   const key=tokenEncryptionKey();
   expect(key.length).toBe(32);
   expect(key.toString("hex")).not.toBe(process.env.PARLE_API_KEY);
   const sealed=sealToken("secret","owner","access");
   expect(openToken(sealed,"owner","access")).toBe("secret");
   process.env.PARLE_API_KEY="13".repeat(32);
   expect(()=>openToken(sealed,"owner","access")).toThrow();
 } finally {
   if (prev) process.env.PARLE_TOKEN_ENCRYPTION_KEY=prev; else delete process.env.PARLE_TOKEN_ENCRYPTION_KEY;
   if (prior) process.env.PARLE_API_KEY=prior; else delete process.env.PARLE_API_KEY;
 }
});
