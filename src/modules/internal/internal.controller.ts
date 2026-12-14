import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { PaginatedResponse } from '../../common/responses/paginated-api.response';
import { AllowSuspendedOrganization } from '../../core/organization-status/allow-suspended-organization.decorator';
import { CurrentPlatformActor, type PlatformActor } from './current-platform-actor.decorator';
import { AddOrganizationUserDTO } from './dto/add-organization-user.dto';
import { CreateOrganizationDTO } from './dto/create-organization.dto';
import { GetOrganizationsQueryDTO } from './dto/get-organizations-query.dto';
import { GetPlatformAuditLogsQueryDTO } from './dto/get-platform-audit-logs-query.dto';
import { SuspendOrganizationDTO } from './dto/suspend-organization.dto';
import {
  AddedOrganizationUser,
  InternalService,
  OrganizationDetail,
  OrganizationListItem,
  OrganizationStatusView,
} from './internal.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { PlatformAuditLogView, PlatformAuditService } from './platform-audit.service';
import { INTERNAL_THROTTLE } from './platform.constants';

/**
 * Platform-owner API. Needs a signed-in user with platform_role
 * 'platform_admin' (401 signed out, 403 otherwise), is limited to 10 requests
 * a minute per route, and works whatever the admin's active organization's status.
 */
@ApiTags('Internal')
@Controller('internal')
@UseGuards(PlatformAdminGuard)
@Throttle(INTERNAL_THROTTLE)
@AllowSuspendedOrganization()
export class InternalController {
  constructor(
    private readonly internalService: InternalService,
    private readonly platformAuditService: PlatformAuditService,
  ) {}

  @Post('organizations')
  @ApiOperation({ summary: 'Create an organization and its owner' })
  async createOrganization(
    @Body() body: CreateOrganizationDTO,
    @CurrentPlatformActor() actor: PlatformActor,
  ): Promise<OrganizationDetail & { ownerCreated: boolean }> {
    return this.internalService.createOrganization(body, actor);
  }

  @Get('organizations')
  @ApiOperation({ summary: 'List organizations' })
  async getAllOrganizations(@Query() query: GetOrganizationsQueryDTO): Promise<PaginatedResponse<OrganizationListItem>> {
    return this.internalService.getAllOrganizations(query);
  }

  @Get('organizations/:id')
  @ApiOperation({ summary: 'Get an organization with its owner, member count and teams' })
  async getOrganization(@Param('id', ParseUUIDPipe) id: string): Promise<OrganizationDetail> {
    return this.internalService.getOrganization(id);
  }

  @Post('organizations/:id/users')
  @ApiOperation({ summary: 'Add a new or existing user to an organization' })
  async addOrganizationUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AddOrganizationUserDTO,
    @CurrentPlatformActor() actor: PlatformActor,
  ): Promise<AddedOrganizationUser> {
    return this.internalService.addOrganizationUser(id, body, actor);
  }

  @Post('organizations/:id/suspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Suspend an organization' })
  async suspendOrganization(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SuspendOrganizationDTO,
    @CurrentPlatformActor() actor: PlatformActor,
  ): Promise<OrganizationStatusView> {
    return this.internalService.suspendOrganization(id, body.reason, actor);
  }

  @Post('organizations/:id/reactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reactivate a suspended organization' })
  async reactivateOrganization(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPlatformActor() actor: PlatformActor,
  ): Promise<OrganizationStatusView> {
    return this.internalService.reactivateOrganization(id, actor);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'List platform admin actions, newest first' })
  async getPlatformAuditLogs(
    @Query() query: GetPlatformAuditLogsQueryDTO,
  ): Promise<PaginatedResponse<PlatformAuditLogView>> {
    return this.platformAuditService.getPlatformAuditLogs(query);
  }
}
