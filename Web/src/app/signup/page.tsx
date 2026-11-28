"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { EMAIL_OTP_LENGTH } from "@krishecarbon/shared";
import { fetchOwnProfile } from "@/lib/awsDataBrowser";
import { checkSignupEmail, completeSignup } from "./actions";

function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [step, setStep] = useState("loading");
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSession, setOtpSession] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [linkExpired, setLinkExpired] = useState(false);

  useEffect(() => {
    let settled = false;

    function showFallback(msg?: string) {
      if (settled) return;
      settled = true;
      if (msg) setError(msg);
      setLinkExpired(!!msg);
      setStep("otp-email");
      window.history.replaceState(null, "", "/signup");
    }

    async function init() {
      const queryError = searchParams.get("error_description");
      if (queryError) {
        showFallback(decodeURIComponent(queryError.replace(/\+/g, " ")));
        return;
      }

      const hash = window.location.hash.replace(/^#/, "");
      const hashParams = new URLSearchParams(hash);
      const hashError =
        hashParams.get("error_description") || hashParams.get("error");

      if (hashError) {
        showFallback(hashError.replace(/\+/g, " "));
        return;
      }

      try {
        const profile = await fetchOwnProfile<{ id: string; email?: string }>();
        if (profile?.id && !settled) {
          settled = true;
          setUserId(profile.id);
          setEmail(profile.email ?? "");
          setStep("setup");
          return;
        }
      } catch (err) {
        showFallback(err instanceof Error ? err.message : "Unknown error");
        return;
      }

      if (!settled) {
        settled = true;
        setStep("otp-email");
      }
    }

    init();
  }, [searchParams]);

  async function sendOtp() {
    if (!email) {
      setError("Enter your email");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const check = await checkSignupEmail(email);
      if (!check.allowed) {
        if (check.reason === "not_found") {
          setError("No account found. Contact your admin.");
        } else if (check.reason === "already_active") {
          setError("Account already set up. Use the login page.");
        } else if (check.reason === "disabled") {
          setError("This account is disabled. Contact your admin.");
        } else {
          setError("Unable to verify this email.");
        }
        setLoading(false);
        return;
      }

      const response = await fetch("/api/auth/cognito/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const body = (await response.json().catch(() => null)) as {
        message?: string;
        session?: string;
      } | null;
      if (!response.ok || !body?.session) {
        throw new Error(body?.message || "Could not send the code.");
      }

      setOtpSession(body.session);
      setStep("otp-code");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    }

    setLoading(false);
  }

  async function verifyOtp() {
    setLoading(true);
    setError("");

    const response = await fetch("/api/auth/cognito/otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code: otp, session: otpSession }),
    });
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    if (!response.ok) {
      setError(body?.message || "That code doesn't match.");
      setLoading(false);
      return;
    }

    const profile = await fetchOwnProfile<{ id: string; email?: string }>();
    if (!profile?.id) {
      setError("Signed in, but the account profile was not found.");
      setLoading(false);
      return;
    }

    setUserId(profile.id);
    setEmail(profile.email ?? email);
    setStep("setup");

    setLoading(false);
  }

  async function handleSubmit() {
    setError("");

    if (!userId) {
      setError("Sign in again, then finish setup.");
      return;
    }

    setLoading(true);

    try {
      await completeSignup({ userId });
      setStep("done");
      setTimeout(() => router.replace("/"), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    }

    setLoading(false);
  }

  return (
    <div className="w-[400px] max-w-full bg-white rounded-xl border border-gray-200 shadow-sm">
      <div className="px-6 pt-8 pb-6 text-center border-b">
        <div className="flex justify-center mb-3">
          <img
            src="/icons/logo-vertical.png"
            alt="KriSHE Carbon"
            className="h-16 w-auto"
          />
        </div>
        <h1 className="text-lg font-semibold text-gray-900">
          Set up your account
        </h1>
      </div>

      <div className="px-6 py-6 space-y-4">
        {error && (
          <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">
            {error}
          </div>
        )}

        {step === "loading" && (
          <p className="text-sm text-gray-500 text-center py-4">
            Verifying your invite…
          </p>
        )}

        {step === "otp-email" && (
          <>
            {linkExpired && (
              <p className="text-sm text-amber-700 bg-amber-50 border border-amber-100 rounded-md px-3 py-2">
                Your invite link expired or was already used (Gmail warnings
                can cause this). Verify your email below instead.
              </p>
            )}

            <p className="text-sm text-gray-600 text-center">
              Enter the email your admin registered. We&apos;ll send a one-time
              code so you can finish setting up this account.
            </p>

            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1">
                Work or personal email
              </label>
              <input
                type="email"
                placeholder="you@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-900"
              />
            </div>

            <button
              onClick={sendOtp}
              disabled={loading || !email}
              className="w-full bg-gray-900 text-white py-2.5 rounded-md text-sm font-medium hover:bg-black transition disabled:opacity-60"
            >
              {loading ? "Sending…" : "Send verification code"}
            </button>
          </>
        )}

        {step === "otp-code" && (
          <>
            <p className="text-sm text-gray-500 text-center">
              Code sent to{" "}
              <span className="font-medium text-gray-700">{email}</span>.
            </p>

            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1">
                Verification code
              </label>
              <input
                type="text"
                placeholder={`Enter your ${EMAIL_OTP_LENGTH}-digit OTP`}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={EMAIL_OTP_LENGTH}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, EMAIL_OTP_LENGTH))}
                className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm font-mono text-center focus:outline-none focus:ring-2 focus:ring-gray-900"
              />
            </div>

            <button
              onClick={verifyOtp}
              disabled={loading || !otp}
              className="w-full bg-gray-900 text-white py-2.5 rounded-md text-sm font-medium hover:bg-black transition disabled:opacity-60"
            >
              {loading ? "Verifying…" : "Verify & continue"}
            </button>

            <button
              onClick={() => {
                setStep("otp-email");
                setOtp("");
                setError("");
              }}
              className="w-full text-sm text-gray-500 hover:text-gray-900"
            >
              Use a different email
            </button>
          </>
        )}

        {step === "setup" && (
          <>
            <p className="text-sm text-gray-600 text-center">
              You&apos;re signed in. Finish setup to open the portal. To choose
              a new password, use Forgot password on the sign-in page.
            </p>
            <EmailBadge email={email} />

            <button
              onClick={handleSubmit}
              disabled={loading}
              className="w-full bg-gray-900 text-white py-2.5 rounded-md text-sm font-medium hover:bg-black transition disabled:opacity-60"
            >
              {loading ? "Creating account…" : "Create account"}
            </button>
          </>
        )}

        {step === "done" && (
          <p className="text-sm text-green-700 text-center font-medium py-4">
            Account created! Redirecting…
          </p>
        )}

        <p className="text-center text-sm text-gray-500 pt-2">
          Already set up?{" "}
          <Link
            href="/auth"
            className="text-gray-900 font-medium hover:underline"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

function EmailBadge({ email }: { email: string }) {
  return (
    <div className="bg-gray-50 border border-gray-200 rounded-lg px-4 py-3 text-center">
      <p className="text-xs text-gray-500 uppercase tracking-wide mb-1">
        Your account email
      </p>
      <p className="text-sm font-semibold text-gray-900 break-all">{email}</p>
    </div>
  );
}

export default function SignupPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <Suspense fallback={<p className="text-sm text-gray-500">Loading…</p>}>
        <SignupForm />
      </Suspense>
    </div>
  );
}
