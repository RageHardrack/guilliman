import { JwtService } from '@nestjs/jwt';
import { Logger, Injectable, UnauthorizedException } from '@nestjs/common';

import { LeonLoginDto } from './dtos/leon-login.dto';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service';
import {
  hashPassword,
  verifyPassword,
  needsPasswordRehash,
} from '../../common/password/password-hashing';

/**
 * AUTH-6 (A1): one message for every login failure so the response never
 * reveals whether an email is registered or active.
 */
export const LEON_INVALID_CREDENTIALS_MESSAGE = 'Invalid credentials';

@Injectable()
export class LeonAuthService {
  private readonly logger = new Logger(LeonAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async login(dto: LeonLoginDto) {
    const user = await this.prisma.leonUser.findUnique({
      where: { email: dto.email.toLowerCase() },
    });

    // Always run bcrypt: against the stored hash, or against the dummy hash
    // when the email is unknown (AUTH-6).
    const isPasswordValid = await verifyPassword(
      dto.password,
      user?.password ?? null,
    );

    if (!user || !user.isActive || !isPasswordValid) {
      throw new UnauthorizedException(LEON_INVALID_CREDENTIALS_MESSAGE);
    }

    await this.rehashPasswordIfNeeded(user.id, dto.password, user.password);

    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      app: 'LEON',
    };

    const accessToken = this.jwtService.sign(payload);

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  }

  /**
   * AUTH-7 (A2): raise a legacy hash to the current cost on a successful
   * login. A failure here never blocks the session the user just proved.
   */
  private async rehashPasswordIfNeeded(
    userId: string,
    password: string,
    storedHash: string,
  ): Promise<void> {
    if (!needsPasswordRehash(storedHash)) {
      return;
    }
    try {
      const hashedPassword = await hashPassword(password);
      await this.prisma.leonUser.update({
        where: { id: userId },
        data: { password: hashedPassword },
      });
    } catch (error) {
      this.logger.warn(
        `Could not rehash password for Leon user ${userId}: ${(error as Error).message}`,
      );
    }
  }
}
