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
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import {
  canAssignRole,
  canManageUsers,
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

type OnboardingMethod = 'invite' | 'password';

export interface ProvisionedUser {
  email: string;
  phone?: string;
  signupUrl: string;
  emailSent: boolean;
  activated: boolean;
  onboardingMethod: OnboardingMethod;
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
    const subject = await this.createLogin(loginEmail, password, method === 'password');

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
        await this.sendSetupCode(loginEmail);
      }
    } catch (error) {
      await this.rollback(loginEmail, subject);
      throw error;
    }

    return {
      email: email ?? '',
      phone: phone ?? undefined,
      signupUrl: '/signup',
      emailSent: method === 'invite',
      activated: status === 'active',
      onboardingMethod: method,
    };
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
    if (password.length < 8) {
      throw new BadRequestException('Password must be at least 8 characters.');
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
  ): Promise<string> {
    const client = this.client();
    const poolId = this.poolId();
    let createdUser = false;
    try {
      const created = await client.send(
        new AdminCreateUserCommand({
          UserPoolId: poolId,
          Username: loginEmail,
          TemporaryPassword: password,
          MessageAction: 'SUPPRESS',
          UserAttributes: [
            { Name: 'email', Value: loginEmail },
            { Name: 'email_verified', Value: 'true' },
          ],
        }),
      );
      createdUser = true;
      const subject =
        created.User?.Attributes?.find((item) => item.Name === 'sub')?.Value?.trim() ?? '';
      if (!/^[0-9a-f-]{36}$/i.test(subject)) {
        throw new BadRequestException('Cognito did not return an account id.');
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

  /** Emails a code the person enters on the reset page to choose their password. */
  private async sendSetupCode(loginEmail: string): Promise<void> {
    try {
      await this.client().send(
        new AdminSetUserPasswordCommand({
          UserPoolId: this.poolId(),
          Username: loginEmail,
          Password: this.temporaryPassword(),
          Permanent: true,
        }),
      );
    } catch (error) {
      throw this.cognitoError(error);
    }

    let response: Response;
    try {
      response = await fetch(`https://cognito-idp.${this.region()}.amazonaws.com/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-amz-json-1.1',
          'X-Amz-Target': 'AWSCognitoIdentityProviderService.ForgotPassword',
        },
        body: JSON.stringify({ ClientId: this.clientId(), Username: loginEmail }),
      });
    } catch (error) {
      throw new BadRequestException(this.networkMessage(error));
    }
    if (response.ok) return;
    const body = (await response.json().catch(() => null)) as {
      __type?: string;
      message?: string;
    } | null;
    throw new BadRequestException(this.deliveryMessage(body));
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

  private clientId(): string {
    const clientId = this.config.get<string>('COGNITO_CLIENT_ID')?.trim();
    if (!clientId) throw new BadRequestException('Sign-in is not configured.');
    return clientId;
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

  private deliveryMessage(body: { __type?: string; message?: string } | null): string {
    const type = body?.__type ?? '';
    if (type.includes('LimitExceeded') || type.includes('TooManyRequests')) {
      return 'Too many setup emails. Wait a minute and try again.';
    }
    return 'Could not send the setup email. The account was not created.';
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
