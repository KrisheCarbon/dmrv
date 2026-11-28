import {
  BadRequestException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  findLoginEmailForPhone,
  isIndianMobileLogin,
  toLocalIndianMobile,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';

@Injectable()
export class AuthLookupService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
  ) {}

  async emailForPhone(phone: string): Promise<string | null> {
    if (!isIndianMobileLogin(phone)) {
      throw new BadRequestException(
        'Enter a valid 10-digit mobile number (optionally with +91).',
      );
    }

    const { data, error } = await this.db
      .from('users')
      .select('email, phone, status');

    if (error) {
      throw new BadRequestException(error.message);
    }

    return findLoginEmailForPhone(data ?? [], toLocalIndianMobile(phone));
  }
}
