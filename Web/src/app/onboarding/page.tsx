"use client";

import { useEffect, useState, type ReactNode } from "react";
import { fetchOwnProfile } from "@/lib/awsDataBrowser";
import { useRouter } from "next/navigation";
import { completeOnboarding } from "./actions";

export default function OnboardingPage() {
  const router = useRouter();

  const [step, setStep] = useState("loading");
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function init() {
      const profile = await fetchOwnProfile<{ id: string }>();
      if (profile?.id) {
        setUserId(profile.id);
        setStep("setup");
        return;
      }
      setStep("invalid");
    }

    init();
  }, []);

  async function handleSetup() {
    if (!userId) {
      setError("Sign in again, then finish setup.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      await completeOnboarding({ userId });
      setStep("done");
      setTimeout(() => router.replace("/"), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    }

    setLoading(false);
  }

  if (step === "loading") {
    return (
      <Shell>
        <p className="text-sm text-gray-500 text-center">Loading…</p>
      </Shell>
    );
  }

  if (step === "invalid") {
    return (
      <Shell>
        <p className="text-sm text-red-600 text-center">
          Sign in first to finish setting up your account.
        </p>
        <a
          href="/auth"
          className="block text-center text-sm text-gray-900 font-medium mt-4 hover:underline"
        >
          Go to sign in
        </a>
      </Shell>
    );
  }

  if (step === "done") {
    return (
      <Shell>
        <p className="text-sm text-green-700 text-center font-medium">
          Account set up! Redirecting…
        </p>
      </Shell>
    );
  }

  return (
    <Shell>
      <h2 className="text-lg font-semibold text-gray-900 text-center">
        Finish setup
      </h2>
      <p className="text-sm text-gray-500 text-center mt-1 mb-6">
        You&apos;re signed in. Finish setup to open the portal. To choose a new
        password, use Forgot password on the sign-in page.
      </p>

      {error && <p className="text-sm text-red-600 mt-3">{error}</p>}

      <button
        onClick={handleSetup}
        disabled={loading}
        className="mt-6 w-full bg-gray-900 text-white py-2.5 rounded-md text-sm font-medium hover:bg-black transition disabled:opacity-60"
      >
        {loading ? "Saving…" : "Complete setup"}
      </button>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <div className="w-[400px] max-w-full bg-white rounded-xl border border-gray-200 shadow-sm px-8 py-10">
        <div className="flex justify-center mb-6">
          <img
            src="/icons/logo-vertical.png"
            alt="KriSHE Carbon"
            className="h-14 w-auto"
          />
        </div>
        {children}
      </div>
    </div>
  );
}
