import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Body, Controller, Patch, UseGuards } from '@nestjs/common';

import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { UpdateMyProfileDto } from '../dtos/update-my-profile.dto';
import { UsersService } from '../../application/users.service';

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
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateMyProfileDto,
  ) {
    return this.usersService.updateMyTimezone(user.userId, dto);
  }
}
