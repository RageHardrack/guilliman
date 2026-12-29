import { ApiProperty } from '@nestjs/swagger';

import { IsNotEmpty, IsString } from 'class-validator';

export class LinkPayerTransactionDto {
  @ApiProperty({ example: 'transaction-uuid' })
  @IsString()
  @IsNotEmpty()
  transactionId: string;
}
