import { randomBytes,createCipheriv,createDecipheriv } from "node:crypto";
export function tokenEncryptionKey():Buffer {
  const raw=process.env.PARLE_TOKEN_ENCRYPTION_KEY??"";
  const key=Buffer.from(raw,"base64");
  if(key.length!==32 || key.toString("base64")!==raw) throw new Error("A 32-byte base64 PARLE_TOKEN_ENCRYPTION_KEY is required.");
  return key;
}
export function sealToken(value:string,userId:string,purpose:string) {
  const iv=randomBytes(12);
  const c=createCipheriv("aes-256-gcm",tokenEncryptionKey(),iv);
  c.setAAD(Buffer.from(JSON.stringify([userId,purpose])));
  const ciphertext=Buffer.concat([c.update(value,"utf8"),c.final()]);
  return ["v1",iv.toString("base64url"),c.getAuthTag().toString("base64url"),ciphertext.toString("base64url")].join(".");
}
export function openToken(value:string,userId:string,purpose:string) {
  const [version,iv,tag,ciphertext,...rest]=value.split(".");
  if(version!=="v1"||!iv||!tag||!ciphertext||rest.length) throw Error("Token missing encryption envelope; reconnect.");
  const d=createDecipheriv("aes-256-gcm",tokenEncryptionKey(),Buffer.from(iv,"base64url"));
  d.setAAD(Buffer.from(JSON.stringify([userId,purpose])));
  d.setAuthTag(Buffer.from(tag,"base64url"));
  return Buffer.concat([d.update(Buffer.from(ciphertext,"base64url")),d.final()]).toString("utf8");
}
