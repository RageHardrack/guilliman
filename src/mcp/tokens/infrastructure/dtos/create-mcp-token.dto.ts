import { ApiProperty } from '@nestjs/swagger';

import { Allow } from 'class-validator';

/**
 * Body of `POST /mcp/tokens`. `name` is validated by the McpToken domain entity
 * (required, trimmed, at most 60 characters), so the decorator only whitelists
 * it for the global ValidationPipe and leaves the exact entity error intact.
 */
export class CreateMcpTokenDto {
  @ApiProperty({
    description:
      'Nombre reconocible del token (obligatorio, hasta 60 caracteres)',
    example: 'Hermes laptop',
  })
  @Allow()
  name: unknown;
}
