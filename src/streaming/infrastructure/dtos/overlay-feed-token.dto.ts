import { ApiProperty } from '@nestjs/swagger';

export class CreateOverlayFeedTokenDto {
  @ApiProperty({
    example: 'OBS main show',
    description:
      'Nombre descriptivo del consumidor del feed. El valor del token se muestra una sola vez.',
  })
  name: string;
}
