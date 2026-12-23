import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { LeonAuthService } from './leon-auth.service';
import { LeonRolesGuard } from '../guards/leon-roles.guard';
import { LeonAuthController } from './leon-auth.controller';
import { LeonJwtStrategy } from '../guards/leon-jwt.strategy';
import { resolveLeonJwtSecret } from '../../config/jwt-secrets';
import { LoginRateLimitModule } from '../../common/rate-limit/login-rate-limit.module';

@Module({
  imports: [
    ConfigModule,
    LoginRateLimitModule,
    PassportModule.register({ defaultStrategy: 'leon-jwt' }),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: resolveLeonJwtSecret(configService),
        signOptions: { expiresIn: '7d', algorithm: 'HS256' },
      }),
    }),
  ],
  controllers: [LeonAuthController],
  providers: [LeonAuthService, LeonJwtStrategy, LeonRolesGuard],
  exports: [LeonAuthService, LeonJwtStrategy, LeonRolesGuard, JwtModule],
})
export class LeonAuthModule {}
