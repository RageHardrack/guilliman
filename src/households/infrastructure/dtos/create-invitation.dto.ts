import { ApiProperty } from '@nestjs/swagger';

import { IsEmail } from 'class-validator';
import { Transform } from 'class-transformer';

import { normalizeEmail } from '../../domain/email-normalization';

export class CreateInvitationDto {
  @ApiProperty({ example: 'mama@example.com' })
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  )
  @IsEmail()
  email: string;
}
