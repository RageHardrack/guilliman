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
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';

import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { HouseholdsService } from '../../application/households.service';
import { CreateHouseholdDto } from '../dtos/create-household.dto';
import { RenameHouseholdDto } from '../dtos/rename-household.dto';
import { CreateInvitationDto } from '../dtos/create-invitation.dto';

interface AuthenticatedUser {
  userId: string;
  email: string;
}

function parseOptionalDate(
  field: 'from' | 'to',
  value: string | undefined,
): Date | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(
      `${field} must be a valid ISO 8601 date string`,
    );
  }
  return parsed;
}

@ApiTags('Households')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('households')
export class HouseholdsController {
  constructor(private readonly householdsService: HouseholdsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a household with the caller as owner' })
  @ApiResponse({ status: 201, description: 'Household created' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateHouseholdDto,
  ) {
    return this.householdsService.createHousehold(user.userId, dto.name);
  }

  @Get()
  @ApiOperation({ summary: 'List the caller active households' })
  async list(@CurrentUser() user: AuthenticatedUser) {
    return this.householdsService.listHouseholds(user.userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Household detail with active members' })
  @ApiResponse({ status: 404, description: 'Household not found' })
  async detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.householdsService.getHouseholdDetail(user.userId, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename a household (owner only)' })
  @ApiResponse({ status: 404, description: 'Household not found' })
  async rename(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RenameHouseholdDto,
  ) {
    return this.householdsService.renameHousehold(user.userId, id, dto.name);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a household (owner only)' })
  @ApiResponse({
    status: 409,
    description: 'Household still has bills or templates',
  })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.householdsService.deleteHousehold(user.userId, id);
  }

  @Post(':id/invitations')
  @ApiOperation({ summary: 'Invite an email to the household' })
  @ApiResponse({ status: 201, description: 'Pending invitation' })
  async invite(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateInvitationDto,
  ) {
    return this.householdsService.inviteToHousehold(
      user.userId,
      id,
      dto.email,
    );
  }

  @Get(':id/members')
  @ApiOperation({ summary: 'List active household members' })
  async members(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.householdsService.listMembers(user.userId, id);
  }

  @Delete(':id/members/:userId')
  @ApiOperation({ summary: 'Remove an active member (owner only)' })
  @ApiResponse({
    status: 409,
    description: 'Cannot remove a member with unsettled shares',
  })
  async removeMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('userId') targetUserId: string,
  ) {
    return this.householdsService.removeMember(user.userId, id, targetUserId);
  }

  @Post(':id/leave')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Leave a household as the caller' })
  @ApiResponse({ status: 409, description: 'Unsettled shares or last owner' })
  async leave(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.householdsService.leaveHousehold(user.userId, id);
  }

  @Delete(':id/invitations/:invitationId')
  @ApiOperation({ summary: 'Cancel a pending invitation' })
  async cancelInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('invitationId') invitationId: string,
  ) {
    return this.householdsService.cancelInvitation(
      user.userId,
      id,
      invitationId,
    );
  }

  @Get(':id/bills')
  @ApiOperation({ summary: 'List household bills with shares and settlements' })
  async bills(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.householdsService.listBills(user.userId, id, {
      status,
      from: parseOptionalDate('from', from),
      to: parseOptionalDate('to', to),
    });
  }

  @Get(':id/balances')
  @ApiOperation({ summary: 'Per-counterparty household balances' })
  async balances(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.householdsService.listBalances(user.userId, id);
  }
}
