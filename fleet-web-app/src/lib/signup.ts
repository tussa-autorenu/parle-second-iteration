import type { SupabaseClient } from "@supabase/supabase-js";

export type SignupResult =
  | { ok: true; confirmationRequired: boolean }
  | { ok: false; error: string };

export async function registerAccount(
  auth: Pick<SupabaseClient["auth"], "signUp">,
  email: string,
  password: string,
  origin: string,
): Promise<SignupResult> {
  const { data, error } = await auth.signUp({
    email: email.trim(),
    password,
    options: { emailRedirectTo: new URL("/", origin).href },
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true, confirmationRequired: !data.session };
}
