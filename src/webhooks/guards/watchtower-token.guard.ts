import { ConfigService } from '@nestjs/config';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';

import * as crypto from 'crypto';

export const WATCHTOWER_SECRET_VARIABLE = 'WATCHTOWER_WEBHOOK_SECRET';
export const WATCHTOWER_TOKEN_HEADER = 'x-watchtower-token';
export const MIN_WATCHTOWER_SECRET_LENGTH = 32;
export const WATCHTOWER_UNAUTHORIZED_MESSAGE = 'Unauthorized';

interface TokenRequest {
  headers?: Record<string, string | string[] | undefined>;
}

@Injectable()
export class WatchtowerTokenGuard implements CanActivate, OnModuleInit {
  private readonly logger = new Logger(WatchtowerTokenGuard.name);

  constructor(private readonly configService: ConfigService) {}

  /**
   * Warn once at boot when the shared secret is unusable, without refusing to
   * start: the image may ship before the host sets the variable, and the route
   * itself fails closed until then.
   */
  public onModuleInit(): void {
    if (!this.readConfiguredSecret()) {
      this.logger.warn(
        `${WATCHTOWER_SECRET_VARIABLE} is missing, empty or shorter than ${MIN_WATCHTOWER_SECRET_LENGTH} characters. Every Watchtower webhook request will be rejected with 401 until it is set.`,
      );
    }
  }

  public canActivate(context: ExecutionContext): boolean {
    const expectedSecret = this.readConfiguredSecret();

    if (!expectedSecret) {
      throw new UnauthorizedException(WATCHTOWER_UNAUTHORIZED_MESSAGE);
    }

    const request = context.switchToHttp().getRequest<TokenRequest>();
    const providedToken = this.readTokenHeader(request);

    if (!providedToken) {
      throw new UnauthorizedException(WATCHTOWER_UNAUTHORIZED_MESSAGE);
    }

    const providedBuffer = Buffer.from(providedToken, 'utf8');
    const expectedBuffer = Buffer.from(expectedSecret, 'utf8');

    if (
      providedBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(providedBuffer, expectedBuffer)
    ) {
      throw new UnauthorizedException(WATCHTOWER_UNAUTHORIZED_MESSAGE);
    }

    return true;
  }

  private readConfiguredSecret(): string | undefined {
    const secret = this.configService.get<string>(WATCHTOWER_SECRET_VARIABLE);

    if (typeof secret !== 'string' || secret.trim().length === 0) {
      return undefined;
    }

    if (secret.length < MIN_WATCHTOWER_SECRET_LENGTH) {
      return undefined;
    }

    return secret;
  }

  private readTokenHeader(request: TokenRequest): string | undefined {
    const value =
      request.headers?.[WATCHTOWER_TOKEN_HEADER] ||
      request.headers?.['X-Watchtower-Token'];
    return Array.isArray(value) ? value[0] : value;
  }
}
