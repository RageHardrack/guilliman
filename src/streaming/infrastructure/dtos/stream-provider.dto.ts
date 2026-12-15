import { BadRequestException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { PLATFORMS, Platform, isPlatform } from '../../domain/platform';

export const STREAM_PLATFORM_PARAM_DESCRIPTION =
  'Plataforma del proveedor: twitch, youtube o kick';

export class CreateStreamProviderDto {
  @ApiProperty({
    enum: PLATFORMS,
    example: 'twitch',
    description: STREAM_PLATFORM_PARAM_DESCRIPTION,
  })
  platform: string;

  @ApiProperty({
    example: 'abcd1234efgh5678',
    description:
      'Client id de la aplicación en la plataforma. Nunca se devuelve completo: las respuestas lo enmascaran.',
  })
  clientId: string;

  @ApiProperty({
    example: 'shh-client-secret',
    description:
      'Client secret. Se guarda cifrado con AES-256-GCM y no se devuelve nunca.',
  })
  clientSecret: string;

  @ApiPropertyOptional({
    example: 'a-10-to-100-char-secret',
    description:
      'Webhook secret (10-100 caracteres ASCII). Si se omite, Guilliman genera uno y lo devuelve una sola vez en la respuesta de creación.',
  })
  webhookSecret?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['user:read:chat'],
    description: 'Scopes concedidos a la aplicación en la plataforma',
  })
  scopes?: string[];

  @ApiPropertyOptional({
    example: true,
    description: 'Habilita el proveedor desde el registro',
    default: true,
  })
  enabled?: boolean;
}

export class UpdateStreamProviderDto {
  @ApiPropertyOptional({
    example: 'shh-rotated-client-secret',
    description:
      'Nuevo client secret. Reemplaza el cifrado anterior; el anterior deja de descifrar.',
  })
  clientSecret?: string;

  @ApiPropertyOptional({
    example: 'a-rotated-10-to-100-char-secret',
    description:
      'Nuevo webhook secret (10-100 caracteres ASCII). Rotarlo obliga a recrear las suscripciones de la plataforma.',
  })
  webhookSecret?: string;

  @ApiPropertyOptional({
    example: false,
    description: 'Habilita o deshabilita el proveedor',
  })
  enabled?: boolean;
}

/**
 * The `:platform` path parameter is validated before it reaches a repository:
 * the repo registers no `ValidationPipe` (domain/platform.ts guard).
 */
export function parseStreamPlatform(value: unknown): Platform {
  if (!isPlatform(value)) {
    throw new BadRequestException(
      'Unknown stream platform: expected one of twitch, youtube, kick',
    );
  }

  return value;
}
