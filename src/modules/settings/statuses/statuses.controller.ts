import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { GetStatusesQueryDTO } from './dto/get-statuses-query.dto';
import { StatusesService } from './statuses.service';
import { CurrentOrganizationId } from '../../../common/decorators/current-organization-id.decorator';
import { CreateStatusDTO } from './dto/create-status.dto';
import { UpdateStatusDTO } from './dto/update-status.dto';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';

@Controller('settings/statuses')
export class StatusesController {
  constructor(private readonly statusesService: StatusesService) {}

  @AllowAnonymous()
  @Post()
  async createStatus(
    @Body() body: CreateStatusDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.statusesService.createStatus(body, organizationId, actorUserId);
  }

  @AllowAnonymous()
  @Patch(':id')
  async updateStatus(
    @Param('id') id: string,
    @Body() data: UpdateStatusDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.statusesService.updateStatus(id, data, organizationId, actorUserId);
  }

  @AllowAnonymous()
  @Patch(':id/archive')
  async archiveStatus(
    @Param('id') id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.statusesService.archiveStatus(id, organizationId, actorUserId);
  }

  @AllowAnonymous()
  @Patch(':id/restore')
  async restoreStatus(
    @Param('id') id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.statusesService.restoreStatus(id, organizationId, actorUserId);
  }

  @AllowAnonymous()
  @Get()
  async getStatusesByOrganization(
    @Query() query: GetStatusesQueryDTO,
    @CurrentOrganizationId() organizationId: string,
  ) {
    return this.statusesService.getStatusesByOrganization(query, organizationId);
  }
}
