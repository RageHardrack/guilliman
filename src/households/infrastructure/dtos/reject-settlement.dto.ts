import { ApiPropertyOptional } from '@nestjs/swagger';

import { IsOptional, IsString } from 'class-validator';

export class RejectSettlementDto {
  @ApiPropertyOptional({ example: 'No llegó la transferencia' })
  @IsOptional()
  @IsString()
  reason?: string | null;
}
