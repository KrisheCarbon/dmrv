import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthLookupService } from './auth-lookup.service';
import { CognitoTokenService } from './cognito-token.service';
import { AuthGuard } from './auth.guard';
import { UserProvisionService } from './user-provision.service';

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthGuard, AuthLookupService, CognitoTokenService, UserProvisionService],
  exports: [AuthGuard, CognitoTokenService],
})
export class AuthModule {}
