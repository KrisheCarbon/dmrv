import Link from "next/link";

/** Old bookmarks landed here. Password setup now happens from the emailed link. */
export default function OnboardingPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <div className="w-[400px] max-w-full bg-white rounded-xl border border-gray-200 shadow-sm px-8 py-10 text-center">
        <div className="flex justify-center mb-6">
          <img
            src="/icons/logo-vertical.png"
            alt="KriSHE Carbon"
            className="h-14 w-auto"
          />
        </div>
        <h1 className="text-lg font-semibold text-gray-900">Use your setup link</h1>
        <p className="text-sm text-gray-600 mt-2">
          Open the link in your email, choose a password, and confirm it. Then
          sign in.
        </p>
        <Link
          href="/auth"
          className="inline-block mt-6 text-sm font-medium text-gray-900 hover:underline"
        >
          Go to sign in
        </Link>
      </div>
    </div>
  );
}
