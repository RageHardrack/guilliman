import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsOptional, IsString } from 'class-validator';

import { Platform } from '../../domain/platform';
import { StreamConnection } from '../../domain/stream-connection';
import { StreamConnectionState } from '../../domain/stream-connection';

/** What `GET /streaming/connections` answers per connection: never a token. */
export interface StreamConnectionView {
  platform: Platform;
  channelId: string;
  displayName: string;
  state: StreamConnectionState;
  expiresAt: string | null;
  lastError: string | null;
}

export function toStreamConnectionView(
  platform: Platform,
  connection: StreamConnection,
): StreamConnectionView {
  const masked = connection.toMaskedJSON();

  return {
    platform,
    channelId: masked.channelId,
    displayName: masked.displayName,
    state: masked.state,
    expiresAt: masked.expiresAt,
    lastError: masked.lastError,
  };
}

/**
 * The platform redirects the browser here with `code` and `state`, or with an
 * `error` when the owner refused the consent screen.
 */
export class OAuthCallbackQueryDto {
  @ApiPropertyOptional({
    description: 'Código de autorización de la plataforma',
  })
  @IsOptional()
  @IsString()
  code?: string;

  @ApiPropertyOptional({
    description: 'State emitido por el endpoint authorize',
  })
  @IsOptional()
  @IsString()
  state?: string;

  @ApiPropertyOptional({
    description: 'Error de la plataforma, si el usuario rechazó',
  })
  @IsOptional()
  @IsString()
  error?: string;

  @ApiPropertyOptional({
    description: 'Descripción del error de la plataforma',
  })
  @IsOptional()
  @IsString()
  error_description?: string;

  @ApiPropertyOptional({
    description:
      'URI con más información del error OAuth, si la plataforma la envía',
  })
  @IsOptional()
  @IsString()
  error_uri?: string;
}
