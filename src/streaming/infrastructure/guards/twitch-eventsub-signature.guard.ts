import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import {
  TwitchWebhookVerification,
  TwitchWebhookVerifier,
} from '../adapters/twitch/twitch-webhook.verifier';

interface WebhookRequest {
  headers?: Record<string, string | string[] | undefined>;
  rawBody?: Buffer | string;
  body?: unknown;
  streamWebhook?: TwitchWebhookVerification;
}

/**
 * The signature guard of `POST /api/v1/webhooks/twitch` (AC 1.7). It holds no
 * scheme of its own: the adapter's verifier decides (provider row, secret,
 * skew, HMAC over the raw bytes), so a third inbound platform adds a guard that
 * delegates to its own verifier, not a branch in this one.
 *
 * A failure is `401` with the reason only, and nothing was parsed, published,
 * deduped or counted.
 */
@Injectable()
export class TwitchEventSubSignatureGuard implements CanActivate {
  constructor(private readonly verifier: TwitchWebhookVerifier) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<WebhookRequest>();
    const result = await this.verifier.verify({
      rawBody: this.rawBody(request),
      headers: this.normalizedHeaders(request),
    });
    if (!result.ok) {
      throw new UnauthorizedException({
        status: 'error',
        reason: result.reason,
      });
    }
    request.streamWebhook = result;

    return true;
  }

  /** The bytes the platform signed, never a re-serialization. */
  private rawBody(request: WebhookRequest): string {
    if (request.rawBody !== undefined) {
      return Buffer.isBuffer(request.rawBody)
        ? request.rawBody.toString('utf8')
        : request.rawBody;
    }
    if (typeof request.body === 'string') {
      return request.body;
    }
    if (request.body !== undefined) {
      return JSON.stringify(request.body);
    }

    return '';
  }

  private normalizedHeaders(
    request: WebhookRequest,
  ): Record<string, string | undefined> {
    const headers: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(request.headers ?? {})) {
      headers[key.toLowerCase()] = Array.isArray(value) ? value[0] : value;
    }

    return headers;
  }
}
