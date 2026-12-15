import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';

import type { FastifyReply } from 'fastify';

import { TwitchWebhookVerification } from '../adapters/twitch/twitch-webhook.verifier';
import { TwitchEventSubSignatureGuard } from '../guards/twitch-eventsub-signature.guard';
import { IngestStreamEventUseCase } from '../../application/use-cases/ingest-stream-event.use-case';

interface VerifiedWebhookRequest {
  streamWebhook?: TwitchWebhookVerification;
}

/**
 * `POST /api/v1/webhooks/twitch` (D10, Webhook endpoints). The guard has already
 * authenticated the bytes; this controller only routes the three envelope types
 * and answers the platform's contract:
 *
 * - `webhook_callback_verification` → `200 text/plain` with the challenge
 *   verbatim (no quotes, no JSON envelope),
 * - `revocation` → `200 { status: 'revoked' }`,
 * - `notification` → `200` with one of the ingest outcomes.
 *
 * Nothing is thrown once the signature passed, except an unexpected internal
 * failure: Twitch treats a 4XX/5XX as a failed delivery and retries.
 */
@ApiTags('Webhooks')
@Controller('webhooks')
export class TwitchWebhookController {
  constructor(private readonly ingest: IngestStreamEventUseCase) {}

  @Post('twitch')
  @HttpCode(HttpStatus.OK)
  @UseGuards(TwitchEventSubSignatureGuard)
  @ApiOperation({ summary: 'Recibir notificaciones EventSub de Twitch' })
  @ApiResponse({ status: 200, description: 'Procesado, ignorado o challenge' })
  @ApiResponse({
    status: 401,
    description: 'Firma ausente, inválida o proveedor no disponible',
  })
  public async handle(
    @Req() request: VerifiedWebhookRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const verified = request.streamWebhook;
    if (verified === undefined || !verified.ok) {
      // Defensive: the guard always sets this, and never for a failed check.
      throw new UnauthorizedException({
        status: 'error',
        reason: 'missing_headers',
      });
    }

    const result = await this.ingest.execute({
      platform: verified.platform,
      messageId: verified.messageId,
      messageType: verified.messageType,
      payload: verified.payload,
    });

    if (result.status === 'challenge') {
      reply.type('text/plain');

      return result.challenge;
    }
    if (result.status === 'revoked') {
      return { status: 'revoked' };
    }
    if (result.status === 'ignored') {
      return { status: 'ignored', reason: result.reason };
    }
    if (result.status === 'error') {
      return { status: 'error', reason: result.reason };
    }

    return { status: 'processed' };
  }
}
