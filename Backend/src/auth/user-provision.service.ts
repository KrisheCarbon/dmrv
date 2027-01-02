import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  AdminSetUserPasswordCommand,
  AdminUpdateUserAttributesCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import {
  assertCanEditUser,
  canAssignRole,
  canManageUsers,
  contactEmail,
  isIndianMobileLogin,
  isPhoneLoginEmail,
  isUserRole,
  phoneLoginEmail,
  toLocalIndianMobile,
  type DatabaseClient,
} from '@krishecarbon/shared';
import { missingAuthSubjectColumn } from './token-identity';
import type { AuthenticatedUser } from './auth.types';
import { DATABASE_CLIENT } from '../database/database.module';
import {
  PasswordLinkError,
  assertPasswordStrength,
  readPasswordLink,
  signPasswordLink,
  type PasswordLinkPurpose,
} from './password-link';

type OnboardingMethod = 'invite' | 'password';

export interface ProvisionedUser {
  id: string;
  email: string;
  phone?: string;
  signupUrl: string;
  emailSent: boolean;
  activated: boolean;
  onboardingMethod: OnboardingMethod;
  /** Present when the portal still has to email the setup link. */
  setupToken?: string;
}

type CreateBody = {
  email?: unknown;
  phone?: unknown;
  role?: unknown;
  first_name?: unknown;
  middle_name?: unknown;
  last_name?: unknown;
  onboardingMethod?: unknown;
  password?: unknown;
  activateNow?: unknown;
  token?: unknown;
};

@Injectable()
export class UserProvisionService {
  private readonly logger = new Logger(UserProvisionService.name);

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
  ) {}

  async create(actor: AuthenticatedUser, raw: unknown): Promise<ProvisionedUser> {
    if (!canManageUsers(actor.role)) {
      throw new ForbiddenException('You do not have permission to manage users.');
    }

    const body = this.readBody(raw);
    const role = typeof body.role === 'string' ? body.role : '';
    if (!isUserRole(role) || !canAssignRole(actor.role, role)) {
      throw new ForbiddenException('You do not have permission to assign this role.');
    }

    const firstName = this.requiredName(body.first_name, 'first name');
    const lastName = this.requiredName(body.last_name, 'last name');
    const middleName = this.optionalText(body.middle_name);
    const email = this.optionalEmail(body.email);
    const phone = this.optionalPhone(body.phone);
    if (!email && !phone) {
      throw new BadRequestException('Enter an email address or a mobile number.');
    }

    const method: OnboardingMethod = body.onboardingMethod === 'password' ? 'password' : 'invite';
    if (method === 'invite' && !email) {
      throw new BadRequestException(
        'Sending a setup email needs an email address. Enter an email, or set a password instead.',
      );
    }

    const password =
      method === 'password' ? this.requirePassword(body.password) : this.temporaryPassword();
    const loginEmail = email ?? phoneLoginEmail(phone!);
    await this.assertLoginAvailable(loginEmail, phone);

    const activateNow = method === 'password' && body.activateNow !== false;
    const status = activateNow ? 'active' : 'pending_auth';
    const subject = await this.createLogin(loginEmail, password, true);

    let setupToken = '';
    try {
      await this.insertProfile({
        id: subject,
        email: loginEmail,
        phone,
        role,
        first_name: firstName,
        middle_name: middleName,
        last_name: lastName,
        status,
      });
      if (method === 'invite') {
        setupToken = this.signLink(subject, loginEmail, 'setup');
      }
    } catch (error) {
      await this.rollback(loginEmail, subject);
      throw error;
    }

    return {
      id: subject,
      email: email ?? '',
      phone: phone ?? undefined,
      signupUrl: '/signup',
      emailSent: false,
      activated: status === 'active',
      onboardingMethod: method,
      setupToken: setupToken || undefined,
    };
  }

  /** Replaces the Cognito password. The person can sign in with it immediately. */
  async setPassword(
    actor: AuthenticatedUser,
    userId: string,
    raw: unknown,
  ): Promise<{ ok: true }> {
    const password = this.requirePassword(this.readBody(raw).password);
    const user = await this.loadManagedUser(actor, userId);
    if (!user.email) {
      throw new BadRequestException('This account has no login.');
    }
    if (user.status === 'disabled') {
      throw new BadRequestException(
        'This user is disabled. Re-enable them before setting a password.',
      );
    }
    await this.applyPassword(user.id, user.email, password);
    if (user.status === 'pending_auth') {
      const updated = await this.db
        .from('users')
        .update({ status: 'active' })
        .eq('id', user.id)
        .eq('status', 'pending_auth');
      if (updated.error) throw new BadRequestException(updated.error.message);
    }
    return { ok: true };
  }

  /** Builds the link the portal emails. Setup links work for 7 days, reset links for 24 hours. */
  async issuePasswordLink(
    actor: AuthenticatedUser,
    userId: string,
  ): Promise<{ setupToken: string; email: string; purpose: PasswordLinkPurpose }> {
    const user = await this.loadManagedUser(actor, userId);
    if (user.status === 'disabled') {
      throw new BadRequestException(
        'This user is disabled. Re-enable them before sending a password link.',
      );
    }
    const inbox = contactEmail(user.email);
    if (!inbox) {
      throw new BadRequestException(
        'This user has no email address. Set a password on their profile instead.',
      );
    }
    const purpose: PasswordLinkPurpose = user.status === 'pending_auth' ? 'setup' : 'reset';
    return {
      setupToken: this.signLink(user.id, this.loginEmail(user.email), purpose),
      email: inbox,
      purpose,
    };
  }

  /** Called from the public setup page. No session yet — the link is the credential. */
  async completePasswordSetup(raw: unknown): Promise<{ ok: true }> {
    const body = this.readBody(raw);
    const token = this.optionalText(body.token);
    if (!token) {
      throw new BadRequestException(
        'This link is invalid or has expired. Ask your admin to send a new one.',
      );
    }
    const password = this.requirePassword(body.password);

    let link: ReturnType<typeof readPasswordLink>;
    try {
      link = readPasswordLink(token, this.linkSecret());
    } catch (error) {
      throw new BadRequestException(
        error instanceof PasswordLinkError
          ? error.message
          : 'This link is invalid or has expired. Ask your admin to send a new one.',
      );
    }

    const { data, error } = await this.db
      .from('users')
      .select('id, email, status')
      .eq('id', link.sub)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    const row = data as { id?: string; email?: string | null; status?: string } | null;
    const loginEmail = this.loginEmail(row?.email);
    if (!row?.id || !loginEmail || loginEmail !== link.email) {
      throw new BadRequestException(
        'This link is invalid or has expired. Ask your admin to send a new one.',
      );
    }
    if (row.status === 'disabled') {
      throw new BadRequestException('This account is disabled. Contact your admin.');
    }
    if (link.purpose === 'setup' && row.status === 'active') {
      throw new BadRequestException(
        'This account already has a password. Sign in, or ask your admin for a new link.',
      );
    }

    await this.applyPassword(row.id, loginEmail, password);
    if (row.status === 'pending_auth') {
      const updated = await this.db
        .from('users')
        .update({ status: 'active' })
        .eq('id', row.id)
        .eq('status', 'pending_auth');
      if (updated.error) throw new BadRequestException(updated.error.message);
    }
    return { ok: true };
  }

  /**
   * Active portal users must already have a Cognito login before password
   * or email-code sign-in. Older profiles can be missing that login.
   */
  async ensureLoginForSignIn(email: string): Promise<void> {
    const loginEmail = this.loginEmail(email);
    if (!loginEmail) return;

    const { data, error } = await this.db
      .from('users')
      .select('id, email, status')
      .ilike('email', loginEmail)
      .maybeSingle();
    if (error || !data) return;

    const row = data as { id?: string; email?: string | null; status?: string };
    if (!row.id || row.status !== 'active') return;
    await this.ensureCognitoLogin(row.id, this.loginEmail(row.email) || loginEmail);
  }

  /** Removes a user created moments ago when the setup email could not be sent. */
  async discardPending(actor: AuthenticatedUser, userId: string): Promise<{ ok: true }> {
    const user = await this.loadManagedUser(actor, userId);
    if (user.status !== 'pending_auth') {
      throw new BadRequestException('This account can no longer be removed from here.');
    }
    await this.rollback(this.loginEmail(user.email), user.id);
    return { ok: true };
  }

  private readBody(raw: unknown): CreateBody {
    if (!raw || typeof raw !== 'object') {
      throw new BadRequestException('Enter the new user details.');
    }
    return raw as CreateBody;
  }

  private requiredName(value: unknown, label: string): string {
    const text = this.optionalText(value);
    if (!text) throw new BadRequestException(`Enter a ${label}.`);
    return text;
  }

  private optionalText(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    return text || null;
  }

  private optionalEmail(value: unknown): string | null {
    const email = this.optionalText(value)?.toLowerCase() ?? null;
    if (!email) return null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || isPhoneLoginEmail(email)) {
      throw new BadRequestException(
        'Enter a valid email address. Personal inboxes like Gmail are allowed.',
      );
    }
    return email;
  }

  private optionalPhone(value: unknown): string | null {
    const phone = this.optionalText(value);
    if (!phone) return null;
    if (!isIndianMobileLogin(phone)) {
      throw new BadRequestException(
        'Enter a valid 10-digit mobile number (optionally with +91).',
      );
    }
    return toLocalIndianMobile(phone);
  }

  private requirePassword(value: unknown): string {
    const password = typeof value === 'string' ? value.trim() : '';
    try {
      assertPasswordStrength(password);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Choose a stronger password.',
      );
    }
    return password;
  }

  private temporaryPassword(): string {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const symbols = '!@#$%&*';
    const all = upper + lower + digits + symbols;
    const chars = [
      upper[randomInt(upper.length)],
      lower[randomInt(lower.length)],
      digits[randomInt(digits.length)],
      symbols[randomInt(symbols.length)],
    ];
    while (chars.length < 16) chars.push(all[randomInt(all.length)]);
    for (let index = chars.length - 1; index > 0; index -= 1) {
      const swap = randomInt(index + 1);
      const current = chars[index];
      chars[index] = chars[swap];
      chars[swap] = current;
    }
    return chars.join('');
  }

  private async assertLoginAvailable(loginEmail: string, phone: string | null): Promise<void> {
    const { data, error } = await this.db.from('users').select('id, email, phone');
    if (error) throw new BadRequestException(error.message);

    const rows = (data ?? []) as Array<{ email?: string | null; phone?: string | null }>;
    const takenEmail = rows.some(
      (row) =>
        typeof row.email === 'string' && row.email.trim().toLowerCase() === loginEmail,
    );
    if (takenEmail) {
      throw new BadRequestException('That email is already used by another account.');
    }

    if (!phone) return;
    const takenPhone = rows.some(
      (row) =>
        typeof row.phone === 'string' &&
        row.phone &&
        toLocalIndianMobile(row.phone) === phone,
    );
    if (takenPhone) {
      throw new BadRequestException('That mobile number is already used by another account.');
    }
  }

  private async createLogin(
    loginEmail: string,
    password: string,
    permanentPassword: boolean,
    legacyId?: string,
  ): Promise<string> {
    const client = this.client();
    const poolId = this.poolId();
    let createdUser = false;
    try {
      const attributes = [
        { Name: 'email', Value: loginEmail },
        { Name: 'email_verified', Value: 'true' },
      ];
      if (legacyId) {
        attributes.push({ Name: 'custom:legacy_id', Value: legacyId });
      }
      const created = await client.send(
        new AdminCreateUserCommand({
          UserPoolId: poolId,
          Username: loginEmail,
          TemporaryPassword: password,
          MessageAction: 'SUPPRESS',
          UserAttributes: attributes,
        }),
      );
      createdUser = true;
      const subject =
        created.User?.Attributes?.find((item) => item.Name === 'sub')?.Value?.trim() ?? '';
      if (!/^[0-9a-f-]{36}$/i.test(subject)) {
        throw new BadRequestException('Cognito did not return an account id.');
      }
      if (!legacyId) {
        await this.writeLegacyId(loginEmail, subject);
      }
      if (permanentPassword) {
        await client.send(
          new AdminSetUserPasswordCommand({
            UserPoolId: poolId,
            Username: loginEmail,
            Password: password,
            Permanent: true,
          }),
        );
      }
      return subject;
    } catch (error) {
      if (createdUser) await this.deleteLogin(loginEmail);
      throw this.cognitoError(error);
    }
  }

  private async insertProfile(row: {
    id: string;
    email: string;
    phone: string | null;
    role: string;
    first_name: string;
    middle_name: string | null;
    last_name: string;
    status: string;
  }): Promise<void> {
    const withSubject = await this.db.from('users').insert({ ...row, auth_subject: row.id });
    if (!withSubject.error) return;
    if (!missingAuthSubjectColumn(withSubject.error)) {
      throw new BadRequestException(withSubject.error.message);
    }
    const plain = await this.db.from('users').insert(row);
    if (plain.error) throw new BadRequestException(plain.error.message);
  }

  private async applyPassword(
    profileId: string,
    loginEmail: string,
    password: string,
  ): Promise<void> {
    await this.ensureCognitoLogin(profileId, loginEmail);
    try {
      await this.client().send(
        new AdminSetUserPasswordCommand({
          UserPoolId: this.poolId(),
          Username: loginEmail,
          Password: password,
          Permanent: true,
        }),
      );
    } catch (error) {
      throw this.cognitoError(error);
    }
  }

  /** Creates the Cognito login when a portal profile exists without one. */
  private async ensureCognitoLogin(profileId: string, loginEmail: string): Promise<void> {
    try {
      const existing = await this.client().send(
        new AdminGetUserCommand({
          UserPoolId: this.poolId(),
          Username: loginEmail,
        }),
      );
      const attrs = existing.UserAttributes ?? [];
      const verified = attrs.find((item) => item.Name === 'email_verified')?.Value;
      const legacy = attrs.find((item) => item.Name === 'custom:legacy_id')?.Value;
      const subject = attrs.find((item) => item.Name === 'sub')?.Value;
      const updates: Array<{ Name: string; Value: string }> = [];
      if (verified !== 'true') {
        updates.push({ Name: 'email_verified', Value: 'true' });
      }
      if (!legacy && subject !== profileId) {
        updates.push({ Name: 'custom:legacy_id', Value: profileId });
      }
      if (updates.length > 0) {
        await this.client().send(
          new AdminUpdateUserAttributesCommand({
            UserPoolId: this.poolId(),
            Username: loginEmail,
            UserAttributes: updates,
          }),
        );
      }
      return;
    } catch (error) {
      if (this.awsName(error) !== 'UserNotFoundException') {
        throw this.cognitoError(error);
      }
    }

    try {
      await this.createLogin(loginEmail, this.temporaryPassword(), true, profileId);
    } catch (error) {
      if (this.awsName(error) === 'UsernameExistsException') return;
      if (error instanceof BadRequestException && /already used/i.test(error.message)) {
        return;
      }
      throw error;
    }
  }

  private async writeLegacyId(loginEmail: string, legacyId: string): Promise<void> {
    await this.client().send(
      new AdminUpdateUserAttributesCommand({
        UserPoolId: this.poolId(),
        Username: loginEmail,
        UserAttributes: [{ Name: 'custom:legacy_id', Value: legacyId }],
      }),
    );
  }

  private signLink(userId: string, loginEmail: string, purpose: PasswordLinkPurpose): string {
    const ttlSeconds = purpose === 'setup' ? 7 * 24 * 60 * 60 : 24 * 60 * 60;
    return signPasswordLink(
      {
        sub: userId,
        email: loginEmail,
        purpose,
        exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      },
      this.linkSecret(),
    );
  }

  private linkSecret(): string {
    const dedicated = this.config.get<string>('PASSWORD_LINK_SECRET')?.trim();
    if (!dedicated || dedicated.length < 16) {
      throw new BadRequestException(
        'Password links are not configured. Set PASSWORD_LINK_SECRET on the API server.',
      );
    }
    return dedicated;
  }

  private loginEmail(email: string | null | undefined): string {
    return String(email || '').trim().toLowerCase();
  }

  private async loadManagedUser(
    actor: AuthenticatedUser,
    userId: string,
  ): Promise<{ id: string; email: string; role: string; status: string }> {
    if (!canManageUsers(actor.role)) {
      throw new ForbiddenException('You do not have permission to manage users.');
    }
    const { data, error } = await this.db
      .from('users')
      .select('id, email, role, status')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    const row = data as { id?: string; email?: string | null; role?: string; status?: string } | null;
    if (!row?.id || !row.role) throw new BadRequestException('User not found.');
    try {
      assertCanEditUser(actor.role, row.role);
    } catch (caught) {
      throw new ForbiddenException(
        caught instanceof Error ? caught.message : 'You do not have permission to edit this user.',
      );
    }
    return {
      id: row.id,
      email: this.loginEmail(row.email),
      role: row.role,
      status: row.status ?? '',
    };
  }

  private async rollback(loginEmail: string, userId: string): Promise<void> {
    const removed = await this.db.from('users').delete().eq('id', userId);
    if (removed.error) {
      this.logger.warn(`Could not remove the unfinished profile ${userId}`);
    }
    await this.deleteLogin(loginEmail);
  }

  private async deleteLogin(loginEmail: string): Promise<void> {
    try {
      await this.client().send(
        new AdminDeleteUserCommand({
          UserPoolId: this.poolId(),
          Username: loginEmail,
        }),
      );
    } catch (error) {
      if (this.awsName(error) === 'UserNotFoundException') return;
      this.logger.warn(`Could not remove the unfinished login for ${loginEmail}`);
    }
  }

  private client(): CognitoIdentityProviderClient {
    return new CognitoIdentityProviderClient({ region: this.region() });
  }

  private region(): string {
    const region = this.config.get<string>('COGNITO_REGION')?.trim();
    if (!region) throw new BadRequestException('Sign-in is not configured.');
    return region;
  }

  private poolId(): string {
    const poolId = this.config.get<string>('COGNITO_USER_POOL_ID')?.trim();
    if (!poolId) throw new BadRequestException('Sign-in is not configured.');
    return poolId;
  }

  private cognitoError(error: unknown): BadRequestException {
    if (error instanceof BadRequestException) return error;
    const name = this.awsName(error);
    const message = error instanceof Error ? error.message : '';
    if (name === 'UsernameExistsException') {
      return new BadRequestException('That email is already used by another account.');
    }
    if (name === 'InvalidPasswordException') {
      return new BadRequestException(
        message || 'Choose a stronger password (at least 8 characters, with a number and a symbol).',
      );
    }
    if (
      name === 'AccessDeniedException' ||
      name === 'UnrecognizedClientException' ||
      name === 'CredentialsProviderError'
    ) {
      return new BadRequestException(
        'The API cannot create logins yet. Cognito admin permission is missing on the server.',
      );
    }
    if (name === 'TooManyRequestsException' || name === 'LimitExceededException') {
      return new BadRequestException('Too many attempts. Wait a minute and try again.');
    }
    if (message === 'fetch failed' || name === 'TimeoutError') {
      return new BadRequestException(this.networkMessage(error));
    }
    if (message) return new BadRequestException(message);
    return new BadRequestException('Could not create the login.');
  }

  private networkMessage(error: unknown): string {
    const cause =
      error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
    return cause
      ? `Could not reach Cognito (${cause}).`
      : 'Could not reach Cognito. Try again in a moment.';
  }

  private awsName(error: unknown): string {
    if (error && typeof error === 'object' && 'name' in error) {
      return String(error.name);
    }
    return '';
  }
}
