import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';

import { Role } from '@prisma/client';

import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { CreateOverlayFeedTokenDto } from '../dtos/overlay-feed-token.dto';
import { OverlayFeedTokenService } from '../../application/services/overlay-feed-token.service';

/**
 * Overlay feed token management (D6): a revocable, read-only credential for
 * the feed, hashed at rest like an MCP token. The plaintext is returned once,
 * at creation, and never again.
 */
@ApiTags('Streaming')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('streaming/tokens')
export class StreamTokensController {
  constructor(private readonly tokens: OverlayFeedTokenService) {}

  @Post()
  @ApiOperation({
    summary: 'Crear un token de overlay (el valor en claro se muestra una vez)',
  })
  @ApiResponse({
    status: 201,
    description: 'Token creado; incluye `token` en claro',
  })
  @ApiResponse({ status: 400, description: 'Nombre inválido' })
  @ApiResponse({ status: 401, description: 'Sin JWT de sesión' })
  @ApiResponse({ status: 403, description: 'JWT sin rol ADMIN' })
  async create(@Body() dto: CreateOverlayFeedTokenDto) {
    return this.tokens.create(dto?.name);
  }

  @Get()
  @ApiOperation({ summary: 'Listar los tokens de overlay (sin el valor)' })
  @ApiResponse({ status: 200, description: 'Metadatos de cada token' })
  async list() {
    return this.tokens.list();
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Revocar un token de overlay' })
  @ApiResponse({ status: 200, description: "{ status: 'revoked' }" })
  @ApiResponse({ status: 404, description: 'Token desconocido o ya revocado' })
  async remove(@Param('id') id: string) {
    return this.tokens.revoke(id);
  }
}
