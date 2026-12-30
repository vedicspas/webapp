"use client";

import { useEffect, useId, useState } from "react";
import { signIn, useSession } from "next-auth/react";
import { setSignupIntent } from "@/lib/signupIntent";
import { TurnstileField, useTurnstileSiteKey } from "@/components/TurnstileField";

type Mode = "login" | "signup";

export function ReviewAuthLightbox({
  open,
  onClose,
  onAuthenticated,
  onBeforeGoogle,
  title = "Please login / sign up to submit your review",
  description = "Your review and photos stay with this listing and will be posted as soon as you continue. New accounts join as a Visitor.",
  loginSubmitLabel = "Sign in and post review",
  signupSubmitLabel = "Create account and post review",
}: {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (session?: { apiToken?: string } | null) => void | Promise<void>;
  onBeforeGoogle?: () => void | Promise<void>;
  title?: string;
  description?: string;
  loginSubmitLabel?: string;
  signupSubmitLabel?: string;
}) {
  const titleId = useId();
  const { update } = useSession();
  const [mode, setMode] = useState<Mode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [captchaReset, setCaptchaReset] = useState(0);
  const siteKey = useTurnstileSiteKey();
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100";

  useEffect(() => {
    if (!open) return;
    setMode("login");
    setError(null);
    setBusy(false);
    setTurnstileToken("");
    setCaptchaReset((n) => n + 1);
    setSignupIntent("visitor");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onClose();
    }
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, busy, onClose]);

  if (!open) return null;

  async function finishAuth() {
    const next = await update();
    await onAuthenticated(next);
  }

  async function submitLogin(e: React.FormEvent) {
    e.preventDefault();
    if (siteKey && !turnstileToken) {
      setError("Please confirm you are human.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await signIn("credentials", { email, password, turnstileToken, redirect: false });
    if (result?.error) {
      setBusy(false);
      setTurnstileToken("");
      setCaptchaReset((n) => n + 1);
      setError("Invalid email or password");
      return;
    }
    try {
      await finishAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Signed in, but we could not continue.");
      setBusy(false);
    }
  }

  async function submitSignup(e: React.FormEvent) {
    e.preventDefault();
    if (siteKey && !turnstileToken) {
      setError("Please confirm you are human.");
      return;
    }
    setBusy(true);
    setError(null);
    setSignupIntent("visitor");
    try {
      const res = await fetch(`${apiUrl}/auth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, email, password, intent: "visitor", turnstileToken }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Registration failed");
      const signedIn = await signIn("credentials", {
        email,
        apiToken: data.apiToken,
        redirect: false,
      });
      if (signedIn?.error) throw new Error("Account created, but sign-in failed. Please sign in.");
      await finishAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
      setTurnstileToken("");
      setCaptchaReset((n) => n + 1);
      setBusy(false);
    }
  }

  async function googleContinue() {
    setBusy(true);
    setError(null);
    try {
      await onBeforeGoogle?.();
    } catch {
      setBusy(false);
      setError("Could not keep your details for Google sign-in. Please sign in with email instead.");
      return;
    }
    setSignupIntent("visitor");
    const next = `${window.location.pathname}${window.location.search}`;
    void signIn("google", { callbackUrl: `/auth/continue?next=${encodeURIComponent(next)}` });
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4"
      role="presentation"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label="Dismiss"
        className="absolute inset-0 bg-veda-950/55 backdrop-blur-sm"
        disabled={busy}
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl bg-white shadow-[0_24px_80px_rgba(16,31,23,0.35)]"
        style={{ animation: "confirm-in 180ms ease-out" }}
      >
        <div className="h-1.5 bg-gradient-to-r from-turmeric-400 via-veda-500 to-veda-800" />
        <div className="px-6 py-6 sm:px-8 sm:py-7">
          <p id={titleId} className="text-lg font-semibold text-veda-900">
            {title}
          </p>
          <p className="mt-2 text-sm text-foreground/70">{description}</p>

          <div className="mt-4 grid grid-cols-2 gap-1 rounded-full bg-veda-50 p-1 text-sm">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode("login");
                setError(null);
                setTurnstileToken("");
                setCaptchaReset((n) => n + 1);
              }}
              className={`rounded-full py-2 font-medium ${
                mode === "login" ? "bg-white text-veda-900 shadow-sm" : "text-foreground/60"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode("signup");
                setError(null);
                setTurnstileToken("");
                setCaptchaReset((n) => n + 1);
              }}
              className={`rounded-full py-2 font-medium ${
                mode === "signup" ? "bg-white text-veda-900 shadow-sm" : "text-foreground/60"
              }`}
            >
              Sign up
            </button>
          </div>

          {mode === "login" ? (
            <form onSubmit={submitLogin} className="mt-5 space-y-3">
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="w-full rounded-lg border border-veda-200 px-3 py-2.5 text-sm"
              />
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-lg border border-veda-200 px-3 py-2.5 text-sm"
              />
              {siteKey ? (
                <TurnstileField key={`login-${captchaReset}`} siteKey={siteKey} onToken={setTurnstileToken} />
              ) : null}
              {error ? <p className="text-sm text-red-600">{error}</p> : null}
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-full bg-veda-700 py-2.5 font-medium text-white hover:bg-veda-600 disabled:opacity-50"
              >
                {busy ? "Signing in…" : loginSubmitLabel}
              </button>
            </form>
          ) : (
            <form onSubmit={submitSignup} className="mt-5 space-y-3">
              <input
                required
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                className="w-full rounded-lg border border-veda-200 px-3 py-2.5 text-sm"
              />
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="w-full rounded-lg border border-veda-200 px-3 py-2.5 text-sm"
              />
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 8 characters)"
                className="w-full rounded-lg border border-veda-200 px-3 py-2.5 text-sm"
              />
              {siteKey ? (
                <TurnstileField key={`signup-${captchaReset}`} siteKey={siteKey} onToken={setTurnstileToken} />
              ) : null}
              {error ? <p className="text-sm text-red-600">{error}</p> : null}
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-full bg-veda-700 py-2.5 font-medium text-white hover:bg-veda-600 disabled:opacity-50"
              >
                {busy ? "Creating account…" : signupSubmitLabel}
              </button>
            </form>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={googleContinue}
            className="mt-3 w-full rounded-full border border-veda-300 py-2.5 text-sm font-medium text-veda-900 hover:bg-veda-50 disabled:opacity-50"
          >
            Continue with Google
          </button>
        </div>
      </div>
    </div>
  );
}
