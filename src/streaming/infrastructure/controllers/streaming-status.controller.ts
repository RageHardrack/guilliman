import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { Role } from '@prisma/client';

import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { GetStreamingStatusUseCase } from '../../application/use-cases/get-streaming-status.use-case';

/**
 * `GET /streaming/status` (AC 1.17): per-platform connection state, transport,
 * last delivery, subscription counts and the feed counters. Admin only, and
 * token-free by construction: the use case answers metadata only.
 */
@ApiTags('Streaming')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('streaming/status')
export class StreamingStatusController {
  constructor(private readonly status: GetStreamingStatusUseCase) {}

  @Get()
  @ApiOperation({
    summary: 'Estado por plataforma y contadores del feed (Admin)',
  })
  @ApiResponse({ status: 200, description: 'Estado sin material de tokens' })
  @ApiResponse({ status: 401, description: 'Sin JWT de sesión' })
  @ApiResponse({ status: 403, description: 'JWT sin rol ADMIN' })
  async read() {
    return this.status.execute();
  }
}
