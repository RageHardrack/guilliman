import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { LeonRole } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';

export class CreateLeonUserDto {
  @ApiProperty({
    example: 'player@example.com',
    description: 'Leon user email',
  })
  @IsString()
  email!: string;

  @ApiProperty({
    example: 'password123',
    description:
      'Leon user password (at least 12 characters, at most 72 UTF-8 bytes)',
  })
  @IsString()
  password!: string;

  @ApiPropertyOptional({
    example: 'Brother Corvus',
    description: 'Leon user name',
  })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({
    enum: LeonRole,
    default: LeonRole.USER,
    description: 'Role',
  })
  @IsOptional()
  @IsEnum(LeonRole)
  role?: LeonRole;
}

export class UpdateLeonUserDto {
  @ApiPropertyOptional({
    example: 'Brother Corvus Updated',
    description: 'Leon user name',
  })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ enum: LeonRole, description: 'Role' })
  @IsOptional()
  @IsEnum(LeonRole)
  role?: LeonRole;

  @ApiPropertyOptional({ example: true, description: 'Account status' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ResetLeonPasswordDto {
  @ApiProperty({
    example: 'newPassword123!',
    description:
      'New password to set for the user (at least 12 characters, at most 72 UTF-8 bytes)',
  })
  @IsString()
  newPassword!: string;
}
