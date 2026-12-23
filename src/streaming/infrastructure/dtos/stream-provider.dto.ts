import { BadRequestException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Allow } from 'class-validator';

import { PLATFORMS, Platform, isPlatform } from '../../domain/platform';

export const STREAM_PLATFORM_PARAM_DESCRIPTION =
  'Plataforma del proveedor: twitch, youtube o kick';

export class CreateStreamProviderDto {
  @ApiProperty({
    enum: PLATFORMS,
    example: 'twitch',
    description: STREAM_PLATFORM_PARAM_DESCRIPTION,
  })
  @Allow()
  platform: string;

  @ApiProperty({
    example: 'abcd1234efgh5678',
    description:
      'Client id de la aplicación en la plataforma. Nunca se devuelve completo: las respuestas lo enmascaran.',
  })
  @Allow()
  clientId: string;

  @ApiProperty({
    example: 'shh-client-secret',
    description:
      'Client secret. Se guarda cifrado con AES-256-GCM y no se devuelve nunca.',
  })
  @Allow()
  clientSecret: string;

  @ApiPropertyOptional({
    example: 'a-10-to-100-char-secret',
    description:
      'Webhook secret (10-100 caracteres ASCII). Si se omite, Guilliman genera uno y lo devuelve una sola vez en la respuesta de creación.',
  })
  @Allow()
  webhookSecret?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['user:read:chat'],
    description: 'Scopes concedidos a la aplicación en la plataforma',
  })
  @Allow()
  scopes?: string[];

  @ApiPropertyOptional({
    example: true,
    description: 'Habilita el proveedor desde el registro',
    default: true,
  })
  @Allow()
  enabled?: boolean;
}

export class UpdateStreamProviderDto {
  @ApiPropertyOptional({
    example: 'shh-rotated-client-secret',
    description:
      'Nuevo client secret. Reemplaza el cifrado anterior; el anterior deja de descifrar.',
  })
  @Allow()
  clientSecret?: string;

  @ApiPropertyOptional({
    example: 'a-rotated-10-to-100-char-secret',
    description:
      'Nuevo webhook secret (10-100 caracteres ASCII). Rotarlo obliga a recrear las suscripciones de la plataforma.',
  })
  @Allow()
  webhookSecret?: string;

  @ApiPropertyOptional({
    example: false,
    description: 'Habilita o deshabilita el proveedor',
  })
  @Allow()
  enabled?: boolean;
}

/**
 * The `:platform` path parameter is validated before it reaches a repository
 * by this guard; the provider payloads keep their exact validation messages in
 * the streaming use cases.
 */
export function parseStreamPlatform(value: unknown): Platform {
  if (!isPlatform(value)) {
    throw new BadRequestException(
      'Unknown stream platform: expected one of twitch, youtube, kick',
    );
  }

  return value;
}
