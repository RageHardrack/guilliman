import { ApiProperty } from '@nestjs/swagger';

import { IsNotEmpty, IsString } from 'class-validator';

export class RenameHouseholdDto {
  @ApiProperty({ example: 'Casa' })
  @IsString()
  @IsNotEmpty()
  name: string;
}
