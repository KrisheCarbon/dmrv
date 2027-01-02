import { NextResponse } from "next/server";
import {
  OTP_EMAIL_REQUIRED_ERROR,
  SIGN_IN_NOT_ALLOWED_ERROR,
  isPhoneLoginEmail,
  parseLoginIdentifier,
} from "@krishecarbon/shared";
import { CognitoRequestError, sendEmailOtp, verifyEmailOtp } from "@/lib/cognitoApi";
import { attachPortalSession } from "@/lib/cognitoCookies";
import { notifyPortalLogin } from "@/lib/portalLoginAlert";
import { accountCanSignIn, sessionIsActive } from "@/lib/signInGate";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    email?: string;
    code?: string;
    session?: string;
  } | null;
  const email = body?.email?.trim().toLowerCase() ?? "";
  const parsed = parseLoginIdentifier(email);
  if (parsed.kind !== "email" || isPhoneLoginEmail(parsed.email)) {
    return NextResponse.json(
      {
        message: isPhoneLoginEmail(email)
          ? OTP_EMAIL_REQUIRED_ERROR
          : "Enter the email address that should receive the code.",
      },
      { status: 400 },
    );
  }

  if (!(await accountCanSignIn(email))) {
    return NextResponse.json({ message: SIGN_IN_NOT_ALLOWED_ERROR }, { status: 403 });
  }

  try {
    if (!body?.code) {
      const session = await sendEmailOtp(email);
      return NextResponse.json({ session });
    }

    const challenge = body.session?.trim() ?? "";
    if (!challenge) {
      return NextResponse.json(
        { message: "Request a new code and try again." },
        { status: 400 },
      );
    }

    const session = await verifyEmailOtp(email, body.code.trim(), challenge);
    if (!(await sessionIsActive(session.idToken))) {
      return NextResponse.json({ message: SIGN_IN_NOT_ALLOWED_ERROR }, { status: 403 });
    }
    const response = NextResponse.json({ ok: true });
    attachPortalSession(response, session);
    await notifyPortalLogin(session.idToken, { method: "Email code", request });
    return response;
  } catch (error) {
    const message =
      error instanceof CognitoRequestError
        ? error.message
        : "Could not complete that request. Try again in a moment.";
    const status = error instanceof CognitoRequestError ? error.status : 400;
    return NextResponse.json({ message }, { status });
  }
}
