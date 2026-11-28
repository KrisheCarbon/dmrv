import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createDatabaseClient, type DatabaseClient } from '@krishecarbon/shared';

export const DATABASE_CLIENT = 'DATABASE_CLIENT';

const logger = new Logger('Database');

@Global()
@Module({
  providers: [
    {
      provide: DATABASE_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService): DatabaseClient => {
        const postgrestUrl = config.get<string>('POSTGREST_URL')?.trim();
        if (!postgrestUrl) {
          throw new Error('POSTGREST_URL must be set in Backend/.env');
        }
        logger.log('Table queries use the AWS database');
        return createDatabaseClient(postgrestUrl);
      },
    },
  ],
  exports: [DATABASE_CLIENT],
})
export class DatabaseModule {}
