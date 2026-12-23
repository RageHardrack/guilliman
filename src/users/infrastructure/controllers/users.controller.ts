import { Body, Controller, Patch, UseGuards } from '@nestjs/common';
import {
  ApiBody,
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { UsersService } from '../../application/users.service';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { UpdateMyProfileDto } from '../dtos/update-my-profile.dto';

interface AuthenticatedUser {
  userId: string;
}

/**
 * Self-service profile of the authenticated user (S3). The owner is always the
 * JWT subject: this controller exposes no `:userId`, so no request can point at
 * another account.
 */
@ApiTags('Users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Patch('me')
  @ApiOperation({
    summary:
      'Actualizar el perfil del usuario autenticado (zona horaria IANA o null)',
  })
  @ApiResponse({
    status: 200,
    description:
      'Perfil actualizado: el mismo cuerpo que GET /auth/me, con `timezone`',
  })
  @ApiResponse({
    status: 400,
    description:
      'Zona horaria inválida, ausente, o un campo distinto de `timezone`',
  })
  @ApiResponse({ status: 401, description: 'No autorizado' })
  @ApiBody({ type: UpdateMyProfileDto })
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ) {
    // No DTO typing on purpose: UsersService owns the single-field contract
    // and its exact Spanish messages, so the global ValidationPipe skips it.
    return this.usersService.updateMyTimezone(user.userId, body);
  }
}
