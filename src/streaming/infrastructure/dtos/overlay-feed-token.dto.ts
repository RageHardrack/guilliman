import { ApiProperty } from '@nestjs/swagger';

import { Allow } from 'class-validator';

export class CreateOverlayFeedTokenDto {
  @ApiProperty({
    example: 'OBS main show',
    description:
      'Nombre descriptivo del consumidor del feed. El valor del token se muestra una sola vez.',
  })
  @Allow()
  name: string;
}
