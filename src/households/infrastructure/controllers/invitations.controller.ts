import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { HouseholdsService } from '../../application/households.service';

interface AuthenticatedUser {
  userId: string;
  email: string;
}

@ApiTags('Households')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly householdsService: HouseholdsService) {}

  @Get('me')
  @ApiOperation({ summary: 'List the caller pending invitations' })
  async mine(@CurrentUser() user: AuthenticatedUser) {
    return this.householdsService.listMyInvitations(user.email);
  }

  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Accept a pending invitation addressed to the caller',
  })
  @ApiResponse({ status: 409, description: 'Invitation is no longer pending' })
  async accept(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.householdsService.acceptInvitation(user.userId, user.email, id);
  }

  @Post(':id/decline')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Decline a pending invitation addressed to the caller',
  })
  @ApiResponse({ status: 409, description: 'Invitation is no longer pending' })
  async decline(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.householdsService.declineInvitation(user.email, id);
  }
}
