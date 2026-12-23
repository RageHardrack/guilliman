import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';

import { Role } from '@prisma/client';
import { ExtractJwt, Strategy } from 'passport-jwt';

import { resolveJwtSecret } from '../config/jwt-secrets';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';

export interface JwtPayload {
  sub: string;
  email: string;
  role: Role;
  app?: string;
  tv?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(configService),
      algorithms: ['HS256'],
    });
  }

  async validate(payload: JwtPayload) {
    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new UnauthorizedException('Usuario no autorizado.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Usuario no autorizado.');
    }

    if (payload.app !== 'TIQUE') {
      throw new UnauthorizedException('Token is not valid for Tique app');
    }

    if (payload.tv !== user.tokenVersion) {
      throw new UnauthorizedException('Token revocado.');
    }

    return { userId: user.id, email: user.email, role: user.role };
  }
}
