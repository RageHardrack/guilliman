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
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';

import { CurrentUser } from '../../../auth/current-user.decorator';
import { JwtAuthGuard } from '../../../auth/jwt-auth.guard';
import { TemplatesService } from '../../application/templates.service';
import { CreateTemplateDto } from '../dtos/create-template.dto';
import { UpdateTemplateDto } from '../dtos/update-template.dto';
import { parseRequiredDate } from './date-parsers';

interface AuthenticatedUser {
  userId: string;
  email: string;
}

@ApiTags('Households')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('households')
export class TemplatesController {
  constructor(private readonly templatesService: TemplatesService) {}

  @Get(':id/templates')
  @ApiOperation({ summary: 'List household templates with participants' })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.templatesService.listTemplates(user.userId, id);
  }

  @Post(':id/templates')
  @ApiOperation({ summary: 'Create a household template' })
  @ApiResponse({ status: 201, description: 'Template created' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateTemplateDto,
  ) {
    return this.templatesService.createTemplate(user.userId, id, {
      name: dto.name,
      estimatedAmount: dto.estimatedAmount,
      currency: dto.currency,
      frequency: dto.frequency,
      customIntervalDays: dto.customIntervalDays,
      nextDueDate: parseRequiredDate('nextDueDate', dto.nextDueDate),
      splitMethod: dto.splitMethod,
      payerUserId: dto.payerUserId,
      participants: dto.participants ?? [],
    });
  }

  @Patch(':id/templates/:templateId')
  @ApiOperation({ summary: 'Partially update a household template' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('templateId') templateId: string,
    @Body() dto: UpdateTemplateDto,
  ) {
    return this.templatesService.updateTemplate(user.userId, id, templateId, {
      name: dto.name,
      estimatedAmount: dto.estimatedAmount,
      currency: dto.currency,
      frequency: dto.frequency,
      customIntervalDays: dto.customIntervalDays,
      nextDueDate:
        dto.nextDueDate !== undefined
          ? parseRequiredDate('nextDueDate', dto.nextDueDate)
          : undefined,
      isActive: dto.isActive,
      splitMethod: dto.splitMethod,
      payerUserId: dto.payerUserId,
      participants: dto.participants,
    });
  }

  @Delete(':id/templates/:templateId')
  @ApiOperation({ summary: 'Delete a household template' })
  async remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('templateId') templateId: string,
  ) {
    return this.templatesService.deleteTemplate(user.userId, id, templateId);
  }
}
