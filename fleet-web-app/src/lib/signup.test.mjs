import assert from "node:assert/strict";
import test from "node:test";
import { registerAccount } from "./signup.ts";

test("registration sends credentials to Supabase and uses the current site's root confirmation URL", async () => {
  let request;
  const auth = { signUp: async (value) => {
    request = value;
    return { data: { user: {}, session: null }, error: null };
  }};
  assert.deepEqual(await registerAccount(auth, " test@example.com ", "example-password", "https://fleet.example.com"), {ok: true, confirmationRequired: true});
  assert.deepEqual(request, {
    email: "test@example.com", password: "example-password",
    options: { emailRedirectTo: "https://fleet.example.com/" },
  });
});

test("registration with an immediate session needs no confirmation notice", async () => {
  const auth = { signUp: async () => ({ data: { session: {} }, error: null }) };
  assert.deepEqual(await registerAccount(auth, "test@example.com", "example-password", "https://fleet.example.com"), {ok: true, confirmationRequired: false});
});

test("registration errors remain errors rather than success notices", async () => {
  const auth = { signUp: async () => ({ data: { session: null }, error: {message: "Signups not allowed"} }) };
  assert.deepEqual(await registerAccount(auth, "test@example.com", "example-password", "https://fleet.example.com"), {ok: false, error: "Signups not allowed"});
});
