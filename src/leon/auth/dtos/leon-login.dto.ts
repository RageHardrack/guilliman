import { ApiProperty } from '@nestjs/swagger';

import { IsString } from 'class-validator';

export class LeonLoginDto {
  @ApiProperty({
    example: 'player@example.com',
    description: 'Leon user email',
  })
  @IsString()
  email!: string;

  @ApiProperty({
    example: 'password123',
    description: 'Leon user password',
  })
  @IsString()
  password!: string;
}
