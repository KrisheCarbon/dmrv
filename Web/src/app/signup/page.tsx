"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { finishPasswordSetup } from "./actions";

function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function savePassword() {
    setLoading(true);
    setError("");
    const result = await finishPasswordSetup(token, password, confirm);
    setLoading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    router.push("/auth?setup=done");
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
        <h1 className="text-lg font-semibold text-gray-900">Choose a password</h1>
      </div>

      <div className="px-6 py-6 space-y-4">
        {error ? (
          <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2">
            {error}
          </div>
        ) : null}

        {token ? (
          <>
            <p className="text-sm text-gray-600 text-center">
              Choose a password for this account. Enter it twice, then you can
              sign in.
            </p>

            <div className="space-y-1">
              <label className="text-sm font-medium text-gray-700">Password</label>
              <input
                type="password"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-900"
              />
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium text-gray-700">
                Confirm password
              </label>
              <input
                type="password"
                autoComplete="new-password"
                placeholder="Repeat the password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-900"
              />
            </div>

            <p className="text-xs text-gray-500">
              Upper and lower case, a number, and a symbol.
            </p>

            <button
              onClick={savePassword}
              disabled={loading || !password || !confirm}
              className="w-full bg-gray-900 text-white py-2.5 rounded-xl text-sm font-medium hover:bg-black transition disabled:opacity-60"
            >
              {loading ? "Saving…" : "Save password"}
            </button>
          </>
        ) : (
          <p className="text-sm text-gray-600 text-center">
            Open the setup link from your email to choose a password. If you
            don&apos;t have one, ask your admin to send it again.
          </p>
        )}

        <p className="text-center text-sm text-gray-500 pt-2">
          Already have a password?{" "}
          <Link href="/auth" className="text-gray-900 font-medium hover:underline">
            Sign in
          </Link>
        </p>
      </div>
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
