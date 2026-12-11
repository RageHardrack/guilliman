import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
} from '@nestjs/common';

import { OAuthCallbackQueryDto } from '../dtos/stream-connection-view.dto';
import { ConnectStreamPlatformUseCase } from '../../application/use-cases/connect-stream-platform.use-case';

/**
 * The OAuth callback (S7, Credentials and OAuth). The platform redirects the
 * browser here, so this route carries **no** guard: the `state` is the
 * credential, validated as single-use and bound to platform and provider.
 *
 * It answers JSON instead of redirecting, because the flow starts from the admin
 * API and there is no panel to land on. No token ever appears in the answer.
 */
@ApiTags('Streaming')
@Controller('streaming/oauth/callback')
export class StreamOAuthCallbackController {
  constructor(private readonly connect: ConnectStreamPlatformUseCase) {}

  @Get(':platform')
  @ApiOperation({ summary: 'Callback OAuth de la plataforma (valida state)' })
  @ApiResponse({ status: 200, description: "{ status: 'connected' }" })
  @ApiResponse({ status: 400, description: 'invalid_state' })
  @ApiResponse({ status: 502, description: 'token_exchange_failed' })
  async callback(
    @Param('platform') platform: string,
    @Query() query: OAuthCallbackQueryDto,
  ) {
    if (typeof query.error === 'string' && query.error !== '') {
      throw new BadRequestException({
        status: 'error',
        reason: 'authorization_denied',
      });
    }

    return this.connect.complete({
      platform,
      code: query.code,
      state: query.state,
    });
  }
}
