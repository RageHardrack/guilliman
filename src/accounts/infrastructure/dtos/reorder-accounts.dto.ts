import { ApiProperty } from '@nestjs/swagger';

import { IsArray, IsString } from 'class-validator';

export class ReorderAccountsDto {
  @ApiProperty({
    type: [String],
    example: ['550e8400-e29b-41d4-a716-446655440000', '…'],
    description:
      'Todos los ids de cuentas del usuario autenticado, exactamente una vez, en el orden deseado',
  })
  @IsArray()
  @IsString({ each: true })
  accountIds: string[];
}
