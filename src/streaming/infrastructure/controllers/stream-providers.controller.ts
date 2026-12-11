import { ConfigService } from '@nestjs/config';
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
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';

import { Role } from '@prisma/client';

import { Platform } from '../../domain/platform';
import { Roles } from '../../../auth/roles.decorator';
import { RolesGuard } from '../../../auth/roles.guard';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { deriveWebhookCallbackUrl } from '../../domain/callback-url';
import { StreamProviderRepository } from '../../application/ports/stream-provider.repository.port';
import { DeleteStreamProviderUseCase } from '../../application/use-cases/delete-stream-provider.use-case';
import { UpdateStreamProviderUseCase } from '../../application/use-cases/update-stream-provider.use-case';
import { ConnectStreamPlatformUseCase } from '../../application/use-cases/connect-stream-platform.use-case';
import { RegisterStreamProviderUseCase } from '../../application/use-cases/register-stream-provider.use-case';
import {
  CreateStreamProviderDto,
  UpdateStreamProviderDto,
  parseStreamPlatform,
} from '../dtos/stream-provider.dto';
import {
  toCreatedStreamProviderView,
  toStreamProviderDetailView,
  toStreamProviderListView,
} from '../dtos/stream-provider-view.dto';

const DEFAULT_PUBLIC_BASE_URL = 'https://api.dragon-azul.dev';

/**
 * The provider registry admin surface (S1, S7/D11): client ids and secrets are
 * rows written only here, never env. Every response is masked, and the only
 * plaintext secret that ever leaves the API is the webhook secret Guilliman
 * generated at creation.
 */
@ApiTags('Streaming')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('streaming/providers')
export class StreamProvidersController {
  constructor(
    private readonly registerUseCase: RegisterStreamProviderUseCase,
    private readonly updateUseCase: UpdateStreamProviderUseCase,
    private readonly connectUseCase: ConnectStreamPlatformUseCase,
    private readonly deleteUseCase: DeleteStreamProviderUseCase,
    private readonly repository: StreamProviderRepository,
    private readonly config: ConfigService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Registrar el proveedor de una plataforma (Admin)' })
  @ApiResponse({
    status: 201,
    description:
      'Proveedor registrado. El clientSecret nunca se devuelve; el webhookSecret solo si Guilliman lo generó.',
  })
  @ApiResponse({
    status: 400,
    description: 'Plataforma desconocida o secreto vacío',
  })
  @ApiResponse({ status: 401, description: 'Autenticación requerida' })
  @ApiResponse({ status: 403, description: 'Rol ADMIN requerido' })
  @ApiResponse({ status: 409, description: 'La plataforma ya está registrada' })
  @ApiResponse({
    status: 503,
    description: 'La clave de cifrado no está disponible',
  })
  async register(
    @Body() dto: CreateStreamProviderDto,
    @CurrentUser() user: { userId: string },
  ) {
    const registered = await this.registerUseCase.execute({
      platform: dto.platform,
      clientId: dto.clientId,
      clientSecret: dto.clientSecret,
      webhookSecret: dto.webhookSecret,
      scopes: dto.scopes,
      enabled: dto.enabled,
      createdByUserId: user.userId,
    });

    return toCreatedStreamProviderView(registered);
  }

  @Get()
  @ApiOperation({ summary: 'Listar los proveedores registrados (Admin)' })
  @ApiResponse({
    status: 200,
    description: 'Vista enmascarada de cada proveedor',
  })
  @ApiResponse({ status: 401, description: 'Autenticación requerida' })
  @ApiResponse({ status: 403, description: 'Rol ADMIN requerido' })
  async list() {
    const providers = await this.repository.findAll();

    return providers.map((provider) =>
      toStreamProviderListView(provider, this.callbackUrl(provider.platform)),
    );
  }

  @Get(':platform')
  @ApiOperation({ summary: 'Obtener un proveedor registrado (Admin)' })
  @ApiResponse({ status: 200, description: 'Vista enmascarada del proveedor' })
  @ApiResponse({ status: 400, description: 'Plataforma desconocida' })
  @ApiResponse({ status: 404, description: 'La plataforma no está registrada' })
  async findOne(@Param('platform') platform: string) {
    const found = await this.repository.findByPlatform(
      parseStreamPlatform(platform),
    );
    if (found === null) {
      throw new NotFoundException(
        `No stream provider is registered for ${platform}`,
      );
    }

    return toStreamProviderDetailView(found, this.callbackUrl(found.platform));
  }

  @Patch(':platform')
  @ApiOperation({
    summary: 'Rotar secretos o habilitar/deshabilitar un proveedor (Admin)',
  })
  @ApiResponse({ status: 200, description: 'Vista enmascarada actualizada' })
  @ApiResponse({
    status: 400,
    description: 'Plataforma desconocida o campo inválido',
  })
  @ApiResponse({ status: 404, description: 'La plataforma no está registrada' })
  @ApiResponse({
    status: 503,
    description: 'La clave de cifrado no está disponible',
  })
  async update(
    @Param('platform') platform: string,
    @Body() dto: UpdateStreamProviderDto,
  ) {
    const updated = await this.updateUseCase.execute({
      platform,
      clientSecret: dto.clientSecret,
      webhookSecret: dto.webhookSecret,
      enabled: dto.enabled,
    });

    return toStreamProviderListView(
      updated,
      this.callbackUrl(updated.platform),
    );
  }

  @Post(':platform/authorize')
  // The spec's registry table answers 200 for this action, not the POST default.
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Iniciar el flujo OAuth de la plataforma (Admin)',
  })
  @ApiResponse({
    status: 200,
    description:
      'authorizeUrl con state de un solo uso; el client secret nunca aparece',
  })
  @ApiResponse({ status: 400, description: 'Plataforma desconocida' })
  @ApiResponse({
    status: 501,
    description: 'La plataforma aún no tiene cliente OAuth en esta fase',
  })
  @ApiResponse({
    status: 503,
    description:
      'Proveedor no registrado o deshabilitado, o cifrado no disponible',
  })
  async authorize(@Param('platform') platform: string) {
    return this.connectUseCase.authorize({ platform });
  }

  @Delete(':platform')
  @ApiOperation({
    summary: 'Eliminar el proveedor y sus suscripciones (Admin)',
  })
  @ApiResponse({
    status: 200,
    description: "{ status: 'deleted', subscriptionsRemoved }",
  })
  @ApiResponse({ status: 400, description: 'Plataforma desconocida' })
  @ApiResponse({ status: 404, description: 'La plataforma no está registrada' })
  async remove(@Param('platform') platform: string) {
    return this.deleteUseCase.execute(platform);
  }

  private callbackUrl(platform: Platform): string | null {
    const baseUrl =
      this.config.get<string>('STREAM_PUBLIC_BASE_URL') ??
      DEFAULT_PUBLIC_BASE_URL;

    return deriveWebhookCallbackUrl(baseUrl, platform);
  }
}
