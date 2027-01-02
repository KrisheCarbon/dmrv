"use server";

import {
  assertCanAssignRole,
  assertCanEditUser,
  canManageUsers,
  isClimapreneurSupervisorSwap,
  isIndianMobileLogin,
  isUserRole,
  toLocalIndianMobile,
  type UserRole,
} from "@krishecarbon/shared";
import { sendPasswordLinkEmail } from "@/lib/setupEmail";
import { backendFetch } from "@/lib/backendApi";
import { serverData } from "@/lib/awsData";
import { getSiteUrl } from "@/lib/siteUrl";
import { fetchPortalProfile } from "@/lib/portalRole";
import type { CreateUserResult, UserFormData } from "@/types";
import { contactEmail, isPhoneLoginEmail } from "./contact";

async function rows() {
  return serverData();
}

async function getActorRole(): Promise<UserRole> {
  const profile = await fetchPortalProfile();

  if (!profile?.role || !canManageUsers(profile.role) || !isUserRole(profile.role)) {
    throw new Error("You do not have permission to manage users.");
  }

  return profile.role;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function requirePassword(password: string | undefined, label = "Password"): string {
  const value = password?.trim() ?? "";
  if (
    value.length < 8 ||
    !/[a-z]/.test(value) ||
    !/[A-Z]/.test(value) ||
    !/\d/.test(value) ||
    !/[^A-Za-z0-9]/.test(value)
  ) {
    throw new Error(
      `${label} must be at least 8 characters and include upper and lower case, a number, and a symbol.`,
    );
  }
  return value;
}

function requirePhone(phone: string | undefined): string {
  const value = phone?.trim() ?? "";
  if (!value || !isIndianMobileLogin(value)) {
    throw new Error("Enter a valid 10-digit mobile number (optionally with +91).");
  }
  return toLocalIndianMobile(value);
}

/** Empty is allowed. A value must be a valid Indian mobile number. */
function optionalPhone(phone: string | undefined): string | null {
  if (!phone?.trim()) return null;
  return requirePhone(phone);
}

function requireContact(email: string | null, phone: string | null): void {
  if (!email && !phone) {
    throw new Error("Enter an email address or a mobile number.");
  }
}

async function assertPhoneAvailable(phone: string | null, excludeId?: string) {
  if (!phone) return;
  const { data, error } = await (await rows()).from("users").select("id, phone");
  if (error) throw new Error(error.message);

  const taken = (data ?? []).some(
    (row) =>
      row.id !== excludeId &&
      row.phone &&
      toLocalIndianMobile(row.phone) === phone,
  );

  if (taken) {
    throw new Error("That mobile number is already used by another account.");
  }
}

/**
 * Production hides the message of any error thrown out of a server action
 * ("An error occurred in the Server Components render..."), so the actions the
 * Users page calls return their error as data. Read it with unwrapUserAction.
 */
export type UserActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function asResult<T>(work: () => Promise<T>): Promise<UserActionResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Something went wrong." };
  }
}

export async function createUser(form: UserFormData) {
  return asResult(() => createUserOrThrow(form));
}

export async function resendSignupEmail(id: string, email: string) {
  return asResult(() => resendSignupEmailOrThrow(id, email));
}

export async function sendPasswordReset(id: string) {
  return asResult(() => sendPasswordResetOrThrow(id));
}

export async function getUserRoleChangeImpact(id: string) {
  return asResult(() => getUserRoleChangeImpactOrThrow(id));
}

export async function updateUser(id: string, form: UserFormData, roleChange?: RoleChangePlan) {
  return asResult(() => updateUserOrThrow(id, form, roleChange));
}

async function createUserOrThrow(form: UserFormData): Promise<CreateUserResult> {
  const actorRole = await getActorRole();
  assertCanAssignRole(actorRole, form.role);

  const rawEmail = form.email?.trim() ?? "";
  let email: string | null = null;
  if (rawEmail) {
    email = normalizeEmail(rawEmail);
    if (!isValidEmail(email) || isPhoneLoginEmail(email)) {
      throw new Error(
        "Enter a valid email address. Personal inboxes like Gmail are allowed.",
      );
    }
  }

  const phone = optionalPhone(form.phone);
  requireContact(email, phone);

  const method = form.onboardingMethod === "password" ? "password" : "invite";
  if (method === "invite" && !email) {
    throw new Error(
      "Sending a setup email needs an email address. Enter an email, or set a password instead.",
    );
  }

  await assertPhoneAvailable(phone);

  const created = await backendFetch<
    CreateUserResult & { id: string; setupToken?: string }
  >("/auth/users", {
    method: "POST",
    body: JSON.stringify({
      email,
      phone,
      role: form.role,
      first_name: form.first_name.trim(),
      middle_name: form.middle_name?.trim() || null,
      last_name: form.last_name.trim(),
      onboardingMethod: method,
      password: method === "password" ? requirePassword(form.password) : undefined,
      activateNow: method === "password" ? Boolean(form.activateNow) : false,
    }),
  });

  let signupUrl = `${getSiteUrl()}/signup`;
  if (method === "invite") {
    if (!created.id || !created.setupToken || !email) {
      throw new Error("Could not prepare the setup link.");
    }
    signupUrl = `${getSiteUrl()}/signup?token=${encodeURIComponent(created.setupToken)}`;
    try {
      await sendPasswordLinkEmail({ to: email, link: signupUrl, kind: "setup" });
    } catch (err) {
      try {
        await backendFetch(`/auth/users/${created.id}/discard`, { method: "POST" });
      } catch {
        throw new Error(
          "The account was created, but the setup email could not be sent. Use Resend setup link on their row.",
        );
      }
      throw new Error(
        err instanceof Error
          ? `${err.message} The account was not created.`
          : "Could not send the setup email. The account was not created.",
      );
    }
  }

  return {
    email: email ?? "",
    phone: phone ?? undefined,
    signupUrl,
    emailSent: method === "invite",
    activated: created.activated,
    onboardingMethod: method,
  };
}

async function emailPasswordLink(id: string): Promise<{ email: string }> {
  const issued = await backendFetch<{
    setupToken: string;
    email: string;
    purpose: "setup" | "reset";
  }>(`/auth/users/${id}/password-link`, { method: "POST" });

  const link = `${getSiteUrl()}/signup?token=${encodeURIComponent(issued.setupToken)}`;
  await sendPasswordLinkEmail({ to: issued.email, link, kind: issued.purpose });
  return { email: issued.email };
}

async function resendSignupEmailOrThrow(id: string, _email: string) {
  const actorRole = await getActorRole();

  const { data: target } = await (await rows())
    .from("users")
    .select("role, email")
    .eq("id", id)
    .single();

  if (!target) throw new Error("User not found.");
  assertCanEditUser(actorRole, target.role);

  if (!contactEmail(target.email)) {
    throw new Error("This user has no email address. Set a password on their profile instead.");
  }

  await emailPasswordLink(id);
  return { emailSent: true };
}

/** Emails an active user a link to choose a new password. The current one keeps working until they do. */
async function sendPasswordResetOrThrow(id: string) {
  const actorRole = await getActorRole();

  const { data: target } = await (await rows())
    .from("users")
    .select("role, email, status")
    .eq("id", id)
    .single();

  if (!target) throw new Error("User not found.");
  assertCanEditUser(actorRole, target.role);

  if (target.status !== "active") {
    throw new Error(
      target.status === "pending_auth"
        ? "This user hasn't chosen a password yet. Use Resend setup link instead."
        : "This user is disabled. Re-enable them before sending a password link.",
    );
  }
  if (!contactEmail(target.email)) {
    throw new Error(
      "This user has no email address. Set a password on their profile instead.",
    );
  }

  return emailPasswordLink(id);
}

export interface RoleChangeNamedItem {
  id: string;
  name: string;
}

export interface RoleChangeKontikkiItem {
  id: string;
  code: string;
  clusterId: string | null;
  clusterName: string;
}

export interface RoleChangeImpact {
  currentRole: string;
  operatorKontikkis: RoleChangeKontikkiItem[];
  supervisedClusters: RoleChangeNamedItem[];
  pendingSoilSamples: number;
  hasBankAccount: boolean;
  clusters: RoleChangeNamedItem[];
  otherSupervisors: RoleChangeNamedItem[];
}

export interface RoleChangePlan {
  keepOperatorAssignments: boolean;
  clusterIds: string[];
  reassignSoilSamplesTo: string | null;
}

function asName(
  value: { name?: string } | { name?: string }[] | null | undefined,
): string {
  const row = Array.isArray(value) ? value[0] : value;
  return row?.name?.trim() || "Unnamed cluster";
}

async function getUserRoleChangeImpactOrThrow(
  id: string,
): Promise<RoleChangeImpact> {
  const actorRole = await getActorRole();

  const { data: target } = await (await rows())
    .from("users")
    .select("id, role")
    .eq("id", id)
    .single();

  if (!target) throw new Error("User not found.");
  assertCanEditUser(actorRole, target.role);

  const [
    operatorLinks,
    supervisorLinks,
    soilCount,
    bankAccount,
    clusters,
    supervisors,
  ] = await Promise.all([
    (await rows())
      .from("kontikki_operators")
      .select("kontikki_id")
      .eq("operator_id", id),
    (await rows())
      .from("cluster_supervisors")
      .select("cluster_id")
      .eq("supervisor_id", id),
    (await rows())
      .from("soil_tests")
      .select("id", { count: "exact", head: true })
      .eq("submitted_to_supervisor_id", id)
      .in("status", ["submitted", "stored"]),
    (await rows())
      .from("climapreneur_bank_accounts")
      .select("id")
      .eq("user_id", id)
      .maybeSingle(),
    (await rows())
      .from("clusters")
      .select("id, name")
      .order("name"),
    (await rows())
      .from("users")
      .select("id, full_name")
      .eq("role", "supervisor")
      .neq("id", id)
      .order("full_name"),
  ]);

  if (operatorLinks.error) throw new Error(operatorLinks.error.message);
  if (supervisorLinks.error) throw new Error(supervisorLinks.error.message);
  if (soilCount.error) throw new Error(soilCount.error.message);
  if (bankAccount.error) throw new Error(bankAccount.error.message);
  if (clusters.error) throw new Error(clusters.error.message);
  if (supervisors.error) throw new Error(supervisors.error.message);

  const kontikkiIds = (operatorLinks.data ?? []).map(
    (row) => row.kontikki_id as string,
  );
  let operatorKontikkis: RoleChangeKontikkiItem[] = [];

  if (kontikkiIds.length > 0) {
    const { data: kontikkis, error: kontikkiError } = await (await rows())
      .from("kontikkis")
      .select(
        "id, kontikki_code, cluster_id, cluster:clusters ( id, name )",
      )
      .in("id", kontikkiIds)
      .order("kontikki_code");

    if (kontikkiError) throw new Error(kontikkiError.message);

    operatorKontikkis = (kontikkis ?? []).map((row) => {
      const cluster = Array.isArray(row.cluster)
        ? row.cluster[0]
        : row.cluster;
      return {
        id: row.id,
        code: row.kontikki_code,
        clusterId: (row.cluster_id as string | null) ?? cluster?.id ?? null,
        clusterName: asName(cluster),
      };
    });
  }

  const clusterNameById = new Map(
    (clusters.data ?? []).map((row) => [row.id as string, asName(row)]),
  );
  const supervisedClusters = (supervisorLinks.data ?? []).map((row) => {
    const clusterId = row.cluster_id as string;
    return {
      id: clusterId,
      name: clusterNameById.get(clusterId) ?? "Unnamed cluster",
    };
  });

  return {
    currentRole: target.role,
    operatorKontikkis,
    supervisedClusters,
    pendingSoilSamples: soilCount.count ?? 0,
    hasBankAccount: Boolean(bankAccount.data),
    clusters: (clusters.data ?? []).map((row) => ({
      id: row.id as string,
      name: asName(row),
    })),
    otherSupervisors: (supervisors.data ?? []).map((row) => ({
      id: row.id as string,
      name: row.full_name?.trim() || "Unnamed supervisor",
    })),
  };
}

async function applyRoleChangePlan(
  userId: string,
  fromRole: string,
  toRole: string,
  plan: RoleChangePlan | undefined,
): Promise<void> {
  if (!isClimapreneurSupervisorSwap(fromRole, toRole)) return;

  const keepOperators = plan?.keepOperatorAssignments ?? true;
  const clusterIds = [...new Set(plan?.clusterIds ?? [])].filter(Boolean);

  if (toRole === "supervisor") {
    if (clusterIds.length === 0) {
      throw new Error(
        "Assign at least one cluster. Supervisors belong to a cluster site.",
      );
    }

    const { error: deleteError } = await (await rows())
      .from("cluster_supervisors")
      .delete()
      .eq("supervisor_id", userId);
    if (deleteError) throw new Error(deleteError.message);

    const { error: insertError } = await (await rows())
      .from("cluster_supervisors")
      .insert(
        clusterIds.map((cluster_id) => ({
          cluster_id,
          supervisor_id: userId,
        })),
      );
    if (insertError) throw new Error(insertError.message);

    await moveClusterMembership(userId, "climapreneur", "supervisor");
  }

  if (toRole === "climapreneur") {
    const impact = await getPendingSoilAndSupervisorState(userId);

    if (impact.pendingSoilSamples > 0) {
      const nextSupervisorId = plan?.reassignSoilSamplesTo?.trim() || "";
      if (!nextSupervisorId) {
        throw new Error(
          "Reassign waiting soil samples to another supervisor before this role change.",
        );
      }
      if (nextSupervisorId === userId) {
        throw new Error("Choose a different supervisor for the waiting samples.");
      }

      const { error: soilError } = await (await rows())
        .from("soil_tests")
        .update({ submitted_to_supervisor_id: nextSupervisorId })
        .eq("submitted_to_supervisor_id", userId)
        .in("status", ["submitted", "stored"]);
      if (soilError) throw new Error(soilError.message);
    }

    const { error: unlinkError } = await (await rows())
      .from("cluster_supervisors")
      .delete()
      .eq("supervisor_id", userId);
    if (unlinkError) throw new Error(unlinkError.message);

    await moveClusterMembership(userId, "supervisor", "climapreneur");
  }

  if (!keepOperators) {
    const { error: operatorError } = await (await rows())
      .from("kontikki_operators")
      .delete()
      .eq("operator_id", userId);
    if (operatorError) throw new Error(operatorError.message);
  }
}

async function moveClusterMembership(
  userId: string,
  fromRole: "supervisor" | "climapreneur",
  toRole: "supervisor" | "climapreneur",
): Promise<void> {
  const fromTable =
    fromRole === "supervisor" ? "cluster_supervisors" : "cluster_climapreneurs";
  const fromColumn = fromRole === "supervisor" ? "supervisor_id" : "climapreneur_id";
  const toTable =
    toRole === "supervisor" ? "cluster_supervisors" : "cluster_climapreneurs";
  const toColumn = toRole === "supervisor" ? "supervisor_id" : "climapreneur_id";

  const { data: current, error: readError } = await (await rows())
    .from(fromTable)
    .select("cluster_id")
    .eq(fromColumn, userId);
  if (readError) throw new Error(readError.message);

  const clusterIds = [
    ...new Set((current ?? []).map((row) => row.cluster_id as string).filter(Boolean)),
  ];

  if (clusterIds.length > 0) {
    const { data: existing, error: existingError } = await (await rows())
      .from(toTable)
      .select("cluster_id")
      .eq(toColumn, userId)
      .in("cluster_id", clusterIds);
    if (existingError) throw new Error(existingError.message);

    const already = new Set(
      (existing ?? []).map((row) => row.cluster_id as string),
    );
    const toInsert = clusterIds
      .filter((clusterId) => !already.has(clusterId))
      .map((cluster_id) => ({
        cluster_id,
        [toColumn]: userId,
      }));

    if (toInsert.length > 0) {
      const { error: insertError } = await (await rows()).from(toTable).insert(toInsert);
      if (insertError) throw new Error(insertError.message);
    }
  }

  const { error: deleteError } = await (await rows())
    .from(fromTable)
    .delete()
    .eq(fromColumn, userId);
  if (deleteError) throw new Error(deleteError.message);
}

async function getPendingSoilAndSupervisorState(userId: string) {
  const { count, error } = await (await rows())
    .from("soil_tests")
    .select("id", { count: "exact", head: true })
    .eq("submitted_to_supervisor_id", userId)
    .in("status", ["submitted", "stored"]);
  if (error) throw new Error(error.message);
  return { pendingSoilSamples: count ?? 0 };
}

async function updateUserOrThrow(
  id: string,
  form: UserFormData,
  roleChange?: RoleChangePlan,
) {
  const actorRole = await getActorRole();

  const { data: target } = await (await rows())
    .from("users")
    .select("role, email")
    .eq("id", id)
    .single();

  if (!target) throw new Error("User not found.");

  assertCanEditUser(actorRole, target.role);
  assertCanAssignRole(actorRole, form.role);

  const phone = optionalPhone(form.phone);
  if (!phone && !contactEmail(target.email)) {
    throw new Error(
      "Enter a mobile number. This account has no email address.",
    );
  }
  await assertPhoneAvailable(phone, id);

  const nextPassword = form.newPassword?.trim()
    ? requirePassword(form.newPassword, "New password")
    : "";
  if (nextPassword && form.status === "disabled") {
    throw new Error("Re-enable the user before setting a password.");
  }

  if (isClimapreneurSupervisorSwap(target.role, form.role)) {
    await applyRoleChangePlan(id, target.role, form.role, roleChange);
  }

  const { error } = await (await rows())
    .from("users")
    .update({
      phone,
      role: form.role,
      status: form.status,
      first_name: form.first_name,
      middle_name: form.middle_name || null,
      last_name: form.last_name,
    })
    .eq("id", id);

  if (error) throw new Error(error.message);

  if (nextPassword) {
    try {
      await backendFetch(`/auth/users/${id}/password`, {
        method: "POST",
        body: JSON.stringify({ password: nextPassword }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not set the password.";
      throw new Error(`Profile saved, but the password was not changed. ${message}`);
    }
  }

  return true;
}

export async function disableUser(id: string) {
  const actorRole = await getActorRole();

  const { data: target } = await (await rows())
    .from("users")
    .select("role")
    .eq("id", id)
    .single();

  if (!target) throw new Error("User not found.");
  assertCanEditUser(actorRole, target.role);

  const { error: dbError } = await (await rows())
    .from("users")
    .update({ status: "disabled" })
    .eq("id", id);

  if (dbError) throw new Error(dbError.message);
  return true;
}
