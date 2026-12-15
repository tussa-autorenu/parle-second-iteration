import "dotenv/config";
import { z } from "zod";
import { tokenEncryptionKey } from "../services/tokenEncryption.js";

const Env = z.object({
  PORT: z.string().default("8080"),
  NODE_ENV: z.string().default("development"),
  LOG_LEVEL: z.string().default("info"),
  DATABASE_URL: z.string().min(10),
  REDIS_URL: z.string().url().optional(),
  CACHE_TTL_SECONDS: z.string().default("10"),
  TESLA_BASE_URL: z.string().url(),
  TESLA_COMMAND_PROXY_URL: z.string().url().optional(),
  WAKE_TIMEOUT_SECONDS: z.string().default("25"),
  WAKE_POLL_INTERVAL_MS: z.string().default("1500"),
  COMMAND_RETRY_COUNT: z.string().default("0"),
  HTTP_TIMEOUT_MS: z.string().default("8000"),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_ANON_KEY: z.string().min(1).optional(),
  FRONTEND_URL: z.string().url().optional(),
  WEB_APP_DEEP_LINK: z.string().url().optional(),
  PARLE_TEST_ALLOWED_USER_IDS: z.string().default(""),
  PARLE_TEST_ALLOWED_VINS: z.string().default(""),
});
const env = Env.parse(process.env);
const csv = (value: string) => new Set(value.split(",").map(v => v.trim()).filter(Boolean));
export const config = {
  port: Number(env.PORT), nodeEnv: env.NODE_ENV, logLevel: env.LOG_LEVEL,
  databaseUrl: env.DATABASE_URL, redisUrl: env.REDIS_URL,
  cacheTtlSeconds: Number(env.CACHE_TTL_SECONDS), teslaBaseUrl: env.TESLA_BASE_URL,
  teslaCommandProxyUrl: env.TESLA_COMMAND_PROXY_URL,
  wakeTimeoutSeconds: Number(env.WAKE_TIMEOUT_SECONDS),
  wakePollIntervalMs: Number(env.WAKE_POLL_INTERVAL_MS),
  commandRetryCount: 0, httpTimeoutMs: Number(env.HTTP_TIMEOUT_MS),
  supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY,
  frontendUrl: env.FRONTEND_URL ?? env.WEB_APP_DEEP_LINK,
  allowedUsers: csv(env.PARLE_TEST_ALLOWED_USER_IDS),
  allowedVins: csv(env.PARLE_TEST_ALLOWED_VINS.toUpperCase()),
};
export function validateTestDeployment() {
  if (config.nodeEnv !== "production") return;
  if (!config.supabaseUrl || !config.supabaseAnonKey || !config.frontendUrl ||
      !config.allowedUsers.size || !config.allowedVins.size ||
      !process.env.TESLA_CLIENT_ID || !process.env.TESLA_CLIENT_SECRET ||
      !process.env.TESLA_AUTH_URL || !process.env.TESLA_TOKEN_URL || !process.env.TESLA_REDIRECT_URI) {
    throw Error("Secure test configuration incomplete: auth, Tesla OAuth, frontend and explicit user/VIN allowlists are required.");
  }
  tokenEncryptionKey();
  for (const endpoint of [config.supabaseUrl, config.frontendUrl, config.teslaBaseUrl,
    config.teslaCommandProxyUrl, process.env.TESLA_AUTH_URL, process.env.TESLA_TOKEN_URL, process.env.TESLA_REDIRECT_URI]) {
    if (endpoint && (new URL(endpoint).protocol !== "https:" || new URL(endpoint).username || new URL(endpoint).password)) throw Error("Secure test endpoints require HTTPS and cannot contain credentials.");
  }
  const fleet = new URL(config.teslaBaseUrl);
  if (!/^fleet-api\.prd\.(na|eu|cn)\.vn\.cloud\.tesla\.com$/.test(fleet.hostname)) throw Error("Use an official regional Fleet API host.");
  if (new URL(process.env.TESLA_AUTH_URL!).hostname !== "auth.tesla.com" ||
      new URL(process.env.TESLA_TOKEN_URL!).hostname !== "fleet-auth.prd.vn.cloud.tesla.com") throw Error("Use official Tesla OAuth endpoints.");
}
