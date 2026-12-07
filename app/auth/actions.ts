"use server";

import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export interface SignInResult {
  ok: boolean;
  error?: string;
}

/**
 * Email and password sign-in, for test accounts.
 *
 * Google is the real front door and stays the primary button. This exists because a tester
 * cannot be handed a Google-only app: the account has to be one that can be given away,
 * and a magic link is not a reliable fallback here — Supabase's verify endpoint can return
 * the session in a URL *fragment*, which `/auth/callback` runs on the server and therefore
 * never sees.
 *
 * Deliberately no sign-up. Accounts are created deliberately, by an admin, which keeps
 * this from being an open registration surface on a four-person private app.
 */
export async function signInWithPassword(
  email: string,
  password: string,
): Promise<SignInResult> {
  if (!email.trim() || !password) {
    return { ok: false, error: "Email and password are both needed." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });

  // Supabase's own message is returned rather than a friendlier one: "Invalid login
  // credentials" is already the right amount of detail, and inventing a distinction
  // between a wrong password and an unknown account would leak which addresses exist.
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
