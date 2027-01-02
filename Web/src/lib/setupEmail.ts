type PasswordLinkKind = "setup" | "reset";

const LOGIN_ALERT_TO = "shanmukh@krishecarbon.com";

type PortalLoginAlert = {
  name: string;
  email: string | null;
  phone: string | null;
  roleLabel: string;
  status: string;
  userId: string | null;
  method: string;
  ipAddress: string | null;
  userAgent: string | null;
  signedInAt: Date;
};

function postmarkConfig(): { token: string; from: string } {
  const token = process.env.POSTMARK_SERVER_TOKEN?.trim();
  const from = process.env.POSTMARK_FROM_EMAIL?.trim();
  if (!token || !from) {
    throw new Error(
      "Setup email is not configured. Set POSTMARK_SERVER_TOKEN and POSTMARK_FROM_EMAIL.",
    );
  }
  return { token, from };
}

async function sendPostmarkEmail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  const { token, from } = postmarkConfig();
  const response = await fetch("https://api.postmarkapp.com/email", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Postmark-Server-Token": token,
    },
    body: JSON.stringify({
      From: from,
      To: input.to,
      Subject: input.subject,
      TextBody: input.text,
      MessageStream: "outbound",
    }),
  });

  if (response.ok) return;

  const body = (await response.json().catch(() => null)) as { Message?: string } | null;
  throw new Error(body?.Message || "Could not send the email.");
}

function formatSignedInAt(value: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
}

/** Emails a link to the password page. The page asks for a password and a confirmation. */
export async function sendPasswordLinkEmail(input: {
  to: string;
  link: string;
  kind: PasswordLinkKind;
}): Promise<void> {
  const subject =
    input.kind === "setup"
      ? "Set up your KriSHE Carbon password"
      : "Choose a new KriSHE Carbon password";
  const intro =
    input.kind === "setup"
      ? "An administrator created a KriSHE Carbon account for you. Open the link, choose a password, and you can sign in."
      : "Open the link below to choose a new password for your KriSHE Carbon account.";
  const lifetime = input.kind === "setup" ? "7 days" : "24 hours";
  const text = [
    intro,
    "",
    input.link,
    "",
    `This link works for ${lifetime}. If you were not expecting it, you can ignore this email.`,
  ].join("\n");

  await sendPostmarkEmail({ to: input.to, subject, text });
}

/** Tells the alert inbox that someone signed in to the web portal. */
export async function sendPortalLoginAlertEmail(input: PortalLoginAlert): Promise<void> {
  const text = [
    "Someone signed in to the KriSHE Carbon web portal.",
    "",
    "Who signed in",
    `Name: ${input.name}`,
    `Email: ${input.email || "—"}`,
    `Phone: ${input.phone || "—"}`,
    `Role: ${input.roleLabel}`,
    `Account status: ${input.status}`,
    `User ID: ${input.userId || "—"}`,
    "",
    "This sign-in",
    `Last login time: ${formatSignedInAt(input.signedInAt)} IST`,
    `Method: ${input.method}`,
    `IP address: ${input.ipAddress || "—"}`,
    `Browser: ${input.userAgent || "—"}`,
    "",
    "This email is sent for web portal sign-in only. Field app sign-in does not send it.",
  ].join("\n");

  await sendPostmarkEmail({
    to: LOGIN_ALERT_TO,
    subject: `Portal sign-in: ${input.name}`,
    text,
  });
}
