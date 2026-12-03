"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { canAccessMobileApp, formatRoleLabel } from "@krishecarbon/shared";
import { resolvePasswordLoginEmail } from "@/lib/loginIdentifier";

function AuthForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [processingInvite, setProcessingInvite] = useState(
    () =>
      typeof window !== "undefined" &&
      window.location.hash.includes("access_token")
  );

  useEffect(() => {
    if (searchParams.get("setup") === "done" || searchParams.get("reset") === "done") {
      setNotice("Your password is saved. Sign in with it.");
    }
    if (searchParams.get("error") === "unauthorized_role") {
      const role = searchParams.get("role") ?? "";
      setError(
        canAccessMobileApp(role)
          ? `${formatRoleLabel(role)}s must sign in through the KriSHE Carbon mobile app only.`
          : "Your account doesn't have access to the web portal. Ask your admin to check your role.",
      );
    }
  }, [searchParams]);

  useEffect(() => {
    async function handleHash() {
      const hash = window.location.hash.replace(/^#/, "");
      if (!hash) return;

      const params = new URLSearchParams(hash);
      const description =
        params.get("error_description") || params.get("error");

      if (description) {
        setProcessingInvite(false);
        setError(
          description.replace(/\+/g, " ") +
            ". Ask your admin for a new setup link."
        );
        window.history.replaceState(null, "", "/auth");
        return;
      }

      if (!hash.includes("access_token")) return;

      setProcessingInvite(false);
      setError("That link is no longer valid. Sign in with your email and password.");
      window.history.replaceState(null, "", "/auth");
    }

    handleHash();
  }, []);

  async function loginWithPassword() {
    setLoading(true);
    setError("");

    try {
      const loginEmail = await resolvePasswordLoginEmail(email);
      const response = await fetch("/api/auth/cognito", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: loginEmail, password }),
      });
      const body = (await response.json().catch(() => null)) as { message?: string } | null;

      if (!response.ok) {
        setError(body?.message || "Unable to sign in");
        setLoading(false);
        return;
      }

      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in");
      setLoading(false);
    }
  }

  if (processingInvite) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <p className="text-sm text-gray-500">Opening sign in…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <div className="w-[380px] max-w-full bg-white rounded-xl border border-gray-200 shadow-sm">
        <div className="px-6 pt-8 pb-6 text-center border-b">
          <div className="flex justify-center mb-3">
            <img
              src="/icons/logo-vertical.png"
              alt="KriSHE Carbon"
              className="h-16 w-auto"
            />
          </div>
          <h1 className="text-lg font-semibold text-gray-900">Sign in</h1>
        </div>

        <div className="px-6 py-6 space-y-4">
          <div className="min-h-[40px]">
            {notice && !error && (
              <div className="text-sm text-green-700 bg-green-50 border border-green-100 rounded-xl px-3 py-2">
                {notice}
              </div>
            )}
            {error && (
              <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2">
                {error}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700">
              Email or mobile number
            </label>
            <input
              type="text"
              placeholder="you@email.com or 10-digit mobile"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-900"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-gray-700">
                Password
              </label>
              <Link
                href="/forgot-password"
                className="text-sm text-gray-500 hover:text-gray-900 hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <input
              type="password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-900"
            />
          </div>

          <button
            onClick={loginWithPassword}
            disabled={loading || !email || !password}
            className="w-full bg-gray-900 text-white py-2.5 rounded-xl text-sm font-medium hover:bg-black transition disabled:opacity-60"
          >
            {loading ? "Signing in…" : "Sign in"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
          <p className="text-sm text-gray-500">Loading…</p>
        </div>
      }
    >
      <AuthForm />
    </Suspense>
  );
}
