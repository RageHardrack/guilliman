import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { AuthController } from './auth.controller';
import { resolveJwtSecret } from '../config/jwt-secrets';
import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { LoginRateLimitModule } from '../common/rate-limit/login-rate-limit.module';

@Module({
  imports: [
    PrismaModule,
    PassportModule,
    ConfigModule,
    LoginRateLimitModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: resolveJwtSecret(configService),
        signOptions: { expiresIn: '7d', algorithm: 'HS256' },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
