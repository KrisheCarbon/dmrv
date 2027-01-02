import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { canSignIn, type DatabaseClient } from '@krishecarbon/shared';
import { AuthUser } from './auth-user.decorator';
import { AuthLookupService } from './auth-lookup.service';
import { AuthGuard } from './auth.guard';
import type { AuthenticatedUser } from './auth.types';
import { UserProvisionService } from './user-provision.service';
import { DATABASE_CLIENT } from '../database/database.module';

const PROFILE_COLUMNS =
  'id, full_name, first_name, last_name, role, status, email, phone, collector_code';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authLookup: AuthLookupService,
    private readonly provision: UserProvisionService,
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
  ) {}

  @Post('login-email')
  @HttpCode(200)
  async loginEmail(@Body() body: { phone?: string }) {
    const email = await this.authLookup.emailForPhone(body.phone ?? '');
    return { email };
  }

  /**
   * Public check used before a password or email-code sign-in.
   * Allowed only when this email is a registered user with status active.
   * Unknown, disabled, and pending signup all return allowed: false.
   */
  @Post('sign-in-allowed')
  @HttpCode(200)
  async signInAllowed(@Body() body: { email?: string }) {
    const email = body.email?.trim().toLowerCase() ?? '';
    if (!email) return { allowed: false };

    const { data, error } = await this.db
      .from('users')
      .select('status')
      .ilike('email', email)
      .maybeSingle();

    if (error || !data) return { allowed: false };
    const allowed = canSignIn(data.status);
    if (allowed) {
      try {
        await this.provision.ensureLoginForSignIn(email);
      } catch {
        // Keep the existing sign-in check. Cognito still decides the login.
      }
    }
    return { allowed };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@AuthUser() user: AuthenticatedUser) {
    const { data, error } = await this.db
      .from('users')
      .select(PROFILE_COLUMNS)
      .eq('id', user.id)
      .maybeSingle();

    if (error || !data) {
      throw new UnauthorizedException('User profile not found');
    }

    return data;
  }

  /** Used before a session exists, while someone is opening an invite. */
  @Post('signup-status')
  @HttpCode(200)
  async signupStatus(@Body() body: { email?: string }) {
    const email = body.email?.trim();
    if (!email) return { allowed: false, reason: 'not_found' };

    const { data, error } = await this.db
      .from('users')
      .select('status')
      .ilike('email', email)
      .maybeSingle();

    if (error) throw new BadRequestException(error.message);
    if (!data) return { allowed: false, reason: 'not_found' };
    if (data.status === 'disabled') return { allowed: false, reason: 'disabled' };
    if (data.status === 'active') return { allowed: false, reason: 'already_active' };
    if (data.status === 'pending_auth') return { allowed: true };
    return { allowed: false, reason: 'unknown' };
  }

  /** Creates the Cognito login and the users row. The portal calls this for every role. */
  @Post('users')
  @UseGuards(AuthGuard)
  createPortalUser(@AuthUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.provision.create(user, body);
  }

  /** Admin sets a password directly. The person signs in with it; no code is emailed. */
  @Post('users/:id/password')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  setUserPassword(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.provision.setPassword(user, id, body);
  }

  /** Returns a signed link token. The portal emails it; this route does not send mail. */
  @Post('users/:id/password-link')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  issuePasswordLink(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.provision.issuePasswordLink(user, id);
  }

  /** Deletes a just-created account when the setup email could not be sent. */
  @Post('users/:id/discard')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  discardPending(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.provision.discardPending(user, id);
  }

  /** Public. The setup page posts the link token plus the chosen password. */
  @Post('password-setup')
  @HttpCode(200)
  completePasswordSetup(@Body() body: unknown) {
    return this.provision.completePasswordSetup(body);
  }

  @Post('signup-complete')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  async signupComplete(@AuthUser() user: AuthenticatedUser) {
    const { error } = await this.db
      .from('users')
      .update({ status: 'active' })
      .eq('id', user.id)
      .eq('status', 'pending_auth');

    if (error) throw new BadRequestException(error.message);
    return { ok: true };
  }
}
