import { Controller, Delete, Get, Param, UseGuards } from '@nestjs/common';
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
import { StreamProviderRepository } from '../../application/ports/stream-provider.repository.port';
import { StreamConnectionRepository } from '../../application/ports/stream-connection.repository.port';
import {
  StreamConnectionView,
  toStreamConnectionView,
} from '../dtos/stream-connection-view.dto';
import { RevokeStreamConnectionUseCase } from '../../application/use-cases/revoke-stream-connection.use-case';

/**
 * The read surface of the connect flow (S7): which platforms are connected, in
 * which state, and why a credential is `degraded`. It answers token metadata
 * only — `expiresAt`, `state`, `lastError` — and never a token or a ciphertext.
 */
@ApiTags('Streaming')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('streaming/connections')
export class StreamConnectionsController {
  constructor(
    private readonly providers: StreamProviderRepository,
    private readonly connections: StreamConnectionRepository,
    private readonly revokeUseCase: RevokeStreamConnectionUseCase,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Listar las conexiones de cada plataforma (Admin)' })
  @ApiResponse({ status: 200, description: 'Estado por conexión, sin tokens' })
  @ApiResponse({ status: 401, description: 'Autenticación requerida' })
  @ApiResponse({ status: 403, description: 'Rol ADMIN requerido' })
  async list(): Promise<StreamConnectionView[]> {
    const providers = await this.providers.findAll();
    const views: StreamConnectionView[] = [];

    for (const provider of providers) {
      if (provider.id === undefined) {
        continue;
      }
      const connections = await this.connections.findByProvider(provider.id);
      for (const connection of connections) {
        views.push(toStreamConnectionView(provider.platform, connection));
      }
    }

    return views;
  }

  @Delete(':platform')
  @ApiOperation({ summary: 'Revocar la conexión de una plataforma (Admin)' })
  @ApiResponse({
    status: 200,
    description: "{ status: 'revoked' } con los tokens borrados",
  })
  @ApiResponse({ status: 400, description: 'Plataforma desconocida' })
  @ApiResponse({ status: 404, description: 'No hay conexión que revocar' })
  async revoke(@Param('platform') platform: string) {
    return this.revokeUseCase.execute(platform);
  }
}
