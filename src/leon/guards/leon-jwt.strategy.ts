import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';

import { LeonRole } from '@prisma/client';
import { ExtractJwt, Strategy } from 'passport-jwt';

import { resolveLeonJwtSecret } from '../../config/jwt-secrets';

export interface LeonJwtPayload {
  sub: string;
  email: string;
  role: LeonRole;
  app: 'LEON';
}

@Injectable()
export class LeonJwtStrategy extends PassportStrategy(Strategy, 'leon-jwt') {
  constructor(configService: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: resolveLeonJwtSecret(configService),
      algorithms: ['HS256'],
    });
  }

  async validate(payload: LeonJwtPayload) {
    if (payload.app !== 'LEON') {
      throw new UnauthorizedException('Token is not valid for Leon app');
    }

    return {
      userId: payload.sub,
      email: payload.email,
      role: payload.role,
      app: payload.app,
    };
  }
}
