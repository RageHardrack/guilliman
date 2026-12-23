import { JwtService } from '@nestjs/jwt';
import {
  Logger,
  ConflictException,
  Injectable,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';

import { LoginDto } from './dtos/login.dto';
import { RegisterDto } from './dtos/register.dto';
import { toUserProfile } from '../users/domain/user-profile';
import { passwordPolicyError } from '../common/password/password-policy';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';
import {
  hashPassword,
  verifyPassword,
  needsPasswordRehash,
} from '../common/password/password-hashing';

/**
 * AUTH-6 (A1): one message for every login failure so the response never
 * reveals whether an email is registered or active.
 */
export const INVALID_CREDENTIALS_MESSAGE = 'Credenciales inválidas.';

/**
 * AUTH-6 (A1): register is ADMIN-only, and the conflict message no longer
 * confirms that the email exists.
 */
export const REGISTRATION_CONFLICT_MESSAGE =
  'No se pudo completar el registro.';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    const policyError = passwordPolicyError(dto.password, 'es');
    if (policyError) {
      throw new BadRequestException(policyError);
    }

    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existing) {
      throw new ConflictException(REGISTRATION_CONFLICT_MESSAGE);
    }

    const hashedPassword = await hashPassword(dto.password);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        password: hashedPassword,
        name: dto.name,
      },
    });

    const accessToken = this.signAccessToken(user);

    return {
      accessToken,
      user: toUserProfile(user),
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    // Always run bcrypt: against the stored hash, or against the dummy hash
    // when the email is unknown (AUTH-6).
    const passwordMatches = await verifyPassword(
      dto.password,
      user?.password ?? null,
    );

    if (!user || !user.isActive || !passwordMatches) {
      throw new UnauthorizedException(INVALID_CREDENTIALS_MESSAGE);
    }

    await this.rehashPasswordIfNeeded(user.id, dto.password, user.password);

    const accessToken = this.signAccessToken(user);

    return {
      accessToken,
      user: toUserProfile(user),
    };
  }

  async logout(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
    });
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('Usuario no encontrado.');
    }

    return toUserProfile(user);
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
      await this.prisma.user.update({
        where: { id: userId },
        data: { password: hashedPassword },
      });
    } catch (error) {
      this.logger.warn(
        `No se pudo actualizar el hash de contraseña del usuario ${userId}: ${(error as Error).message}`,
      );
    }
  }

  private signAccessToken(user: {
    id: string;
    email: string;
    role: string;
    tokenVersion: number;
  }) {
    return this.jwtService.sign({
      sub: user.id,
      email: user.email,
      role: user.role,
      app: 'TIQUE',
      tv: user.tokenVersion,
    });
  }
}
