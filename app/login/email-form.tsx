"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { signInWithPassword } from "@/app/auth/actions";

/**
 * Secondary sign-in, collapsed by default.
 *
 * Google is the front door and should look like it. This is for test accounts, which have
 * to be handed to someone who may not want to attach their Google identity to a
 * half-built app — and for testing on a device that is not signed into the owner's
 * account.
 */
export function EmailForm({ next }: { next?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-4 w-full text-center text-[13px] text-steel underline decoration-line underline-offset-4"
      >
        Sign in with a test account instead
      </button>
    );
  }

  return (
    <form
      className="mt-4 flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        startTransition(async () => {
          const res = await signInWithPassword(email, password);
          if (!res.ok) {
            setError(res.error ?? "Could not sign in.");
            return;
          }
          router.replace(next && next.startsWith("/") ? next : "/");
          router.refresh();
        });
      }}
    >
      <input
        type="email"
        autoComplete="username"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Email"
        className="min-h-[48px] w-full rounded-[10px] border border-line-2 px-3 text-[15px] text-ink"
      />
      <input
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder="Password"
        className="min-h-[48px] w-full rounded-[10px] border border-line-2 px-3 text-[15px] text-ink"
      />
      <button
        type="submit"
        disabled={pending}
        className="min-h-[48px] w-full rounded-[10px] bg-ink text-[15px] font-semibold text-bone disabled:opacity-60"
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>
      {error && (
        <p role="alert" className="text-[13px] text-alert">
          {error}
        </p>
      )}
    </form>
  );
}
