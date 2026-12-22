import axios, { AxiosError } from "axios";
import { config } from "../config/env.js";
import { ApiError } from "../utils/errors.js";

/**
 * Verify a Supabase session against the configured Auth service. The returned
 * user ID and confirmed email come from Supabase, never a client identity header.
 * The publishable/anon key is used only to query Auth, not to authorize commands.
 * Never log tokens.
 */
export interface SupabaseUser {
  userId: string;
  email: string | null;
  sessionId: string;
}

interface SupabaseUserResponse {
  id?: string;
  email?: string | null;
  email_confirmed_at?: string | null;
}

/** Pull a raw bearer token out of an Authorization header value. */
export function extractBearerToken(
  authorizationHeader: string | string[] | undefined,
): string | null {
  const raw = typeof authorizationHeader === "string" ? authorizationHeader : undefined;
  if (!raw) return null;
  const match = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(raw.trim());
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

/**
 * Verify the given bearer token against Supabase Auth and return the user.
 * Throws ApiError(401) for a missing/invalid/expired token, ApiError(500) when
 * the server isn't configured for Supabase verification, and ApiError(502) when
 * Supabase Auth is unreachable.
 */
export async function verifySupabaseAccessToken(
  token: string | null,
): Promise<SupabaseUser> {
  if (!token) {
    throw new ApiError(
      401,
      "auth_error",
      "Sign in required. Missing Supabase access token.",
    );
  }

  const supabaseUrl = config.supabaseUrl;
  const anonKey = config.supabaseAnonKey;
  if (!supabaseUrl || !anonKey) {
    // Misconfiguration, not the caller's fault — surface a clear 500 so ops can
    // set SUPABASE_URL / SUPABASE_ANON_KEY and redeploy.
    throw new ApiError(
      500,
      "server_misconfigured",
      "Renter authentication is not configured on the server.",
    );
  }

  try {
    const res = await axios.get<SupabaseUserResponse>(
      `${supabaseUrl.replace(/\/+$/, "")}/auth/v1/user`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: anonKey,
        },
        timeout: config.httpTimeoutMs,
        maxRedirects: 0,
      },
    );

    const userId = res.data?.id?.trim();
    if (!userId) {
      throw new ApiError(
        401,
        "auth_error",
        "Your session is invalid. Please sign in again.",
      );
    }

    // The exact JWT was verified by the configured Supabase Auth endpoint above.
    // Only now read the signed session claim and require a matching subject.
    let claims: { sub?: string; session_id?: string; role?: string };
    try { claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")); }
    catch { throw new ApiError(401, "auth_error", "Invalid session claims."); }
    if (claims.sub !== userId || claims.role !== "authenticated" ||
        typeof claims.session_id !== "string" || !/^[0-9a-f-]{36}$/i.test(claims.session_id)) {
      throw new ApiError(401, "auth_error", "A verified user session is required.");
    }
    return { userId, sessionId: claims.session_id, email: res.data?.email_confirmed_at ? res.data.email?.trim().toLowerCase() ?? null : null };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    const status = err instanceof AxiosError ? err.response?.status ?? null : null;
    if (status === 400 || status === 401 || status === 403) {
      throw new ApiError(
        401,
        "auth_error",
        "Your session has expired. Please sign out and sign back in.",
      );
    }
    throw new ApiError(
      502,
      "auth_upstream_error",
      "Couldn’t verify your session right now. Please try again.",
    );
  }
}
