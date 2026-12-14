import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRoles } from '@thallesp/nestjs-better-auth';

import { CurrentOrganizationId } from '../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  DeploymentClientOption,
  DeploymentDetail,
  DeploymentView,
  DeploymentsService,
} from './deployments.service';
import { AddDeployedEmployeeDTO } from './dto/add-deployed-employee.dto';
import { CreateDeploymentDTO } from './dto/create-deployment.dto';
import { GetDeploymentsQueryDTO } from './dto/get-deployments-query.dto';
import { UpdateDeployedEmployeeDTO } from './dto/update-deployed-employee.dto';
import { UpdateDeploymentDTO } from './dto/update-deployment.dto';

@ApiTags('Deployments')
@OrgRoles(['owner', 'admin'])
@Controller('deployments')
export class DeploymentsController {
  constructor(private readonly deploymentsService: DeploymentsService) {}

  @Get()
  @ApiOperation({ summary: 'List deployments', description: 'Optionally one client; archived ones only with includeArchived=true.' })
  async getAllDeployments(
    @Query() query: GetDeploymentsQueryDTO,
    @CurrentOrganizationId() organizationId: string,
  ): Promise<DeploymentView[]> {
    return this.deploymentsService.getAllDeployments(organizationId, query);
  }

  // Any member: the "Working for" filters on the roster list these clients.
  @OrgRoles(['owner', 'admin', 'member'])
  @Get('client-options')
  @ApiOperation({ summary: 'Clients that have at least one deployment, as { id, name }' })
  async getDeploymentClientOptions(@CurrentOrganizationId() organizationId: string): Promise<DeploymentClientOption[]> {
    return this.deploymentsService.getDeploymentClientOptions(organizationId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a deployment' })
  async createDeployment(
    @Body() body: CreateDeploymentDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<DeploymentDetail> {
    return this.deploymentsService.createDeployment(organizationId, userId, body);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One deployment with its deployed employees' })
  async getDeployment(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentOrganizationId() organizationId: string,
  ): Promise<DeploymentDetail> {
    return this.deploymentsService.getDeployment(organizationId, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit a deployment' })
  async updateDeployment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateDeploymentDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<DeploymentDetail> {
    return this.deploymentsService.updateDeployment(organizationId, userId, id, body);
  }

  @Post(':id/archive')
  @ApiOperation({ summary: 'Archive a deployment; it can no longer be chosen at clock-in' })
  async archiveDeployment(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<DeploymentDetail> {
    return this.deploymentsService.archiveDeployment(organizationId, userId, id);
  }

  @Post(':id/restore')
  @ApiOperation({ summary: 'Restore an archived deployment' })
  async restoreDeployment(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<DeploymentDetail> {
    return this.deploymentsService.restoreDeployment(organizationId, userId, id);
  }

  @Post(':id/members')
  @ApiOperation({ summary: 'Add a person to a deployment with dates' })
  async addDeployedEmployee(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AddDeployedEmployeeDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<DeploymentDetail> {
    return this.deploymentsService.addDeployedEmployee(organizationId, userId, id, body);
  }

  @Patch(':id/members/:memberId')
  @ApiOperation({ summary: "Change a deployed employee's dates" })
  async updateDeployedEmployee(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body() body: UpdateDeployedEmployeeDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<DeploymentDetail> {
    return this.deploymentsService.updateDeployedEmployee(organizationId, userId, id, memberId, body);
  }

  @Delete(':id/members/:memberId')
  @ApiOperation({ summary: 'Remove a person from a deployment (only when they have no client days in it)' })
  async removeDeployedEmployee(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<DeploymentDetail> {
    return this.deploymentsService.removeDeployedEmployee(organizationId, userId, id, memberId);
  }
}
