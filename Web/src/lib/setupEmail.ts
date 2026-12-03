type PasswordLinkKind = "setup" | "reset";

/** Emails a link to the password page. The page asks for a password and a confirmation. */
export async function sendPasswordLinkEmail(input: {
  to: string;
  link: string;
  kind: PasswordLinkKind;
}): Promise<void> {
  const token = process.env.POSTMARK_SERVER_TOKEN?.trim();
  const from = process.env.POSTMARK_FROM_EMAIL?.trim();
  if (!token || !from) {
    throw new Error(
      "Setup email is not configured. Set POSTMARK_SERVER_TOKEN and POSTMARK_FROM_EMAIL.",
    );
  }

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
      Subject: subject,
      TextBody: text,
      MessageStream: "outbound",
    }),
  });

  if (response.ok) return;

  const body = (await response.json().catch(() => null)) as { Message?: string } | null;
  throw new Error(body?.Message || "Could not send the email.");
}
