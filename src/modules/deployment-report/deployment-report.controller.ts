import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRoles } from '@thallesp/nestjs-better-auth';
import type { Response } from 'express';

import { CurrentOrganizationId } from '../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { DeploymentReportService } from './deployment-report.service';
import { DeploymentReport, DeploymentReportFile } from './deployment-report.types';
import { GetDeploymentReportQueryDTO } from './dto/get-deployment-report-query.dto';

@ApiTags('Deployment report')
@OrgRoles(['owner', 'admin'])
@Controller('deployment-report')
export class DeploymentReportController {
  constructor(private readonly deploymentReportService: DeploymentReportService) {}

  @Get()
  @ApiOperation({ summary: "Deployed employees' days and approved hours for one client and date range" })
  async getDeploymentReport(
    @Query() query: GetDeploymentReportQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<DeploymentReport> {
    return this.deploymentReportService.getDeploymentReport(organizationId, userId, query);
  }

  @Get('export.pdf')
  @ApiOperation({ summary: 'Download the deployment report as PDF' })
  @ApiOkResponse({ description: 'PDF file stream.' })
  async exportDeploymentReportPdf(
    @Query() query: GetDeploymentReportQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return sendFile(response, await this.deploymentReportService.exportDeploymentReportPdf(organizationId, userId, query));
  }

  @Get('export.xlsx')
  @ApiOperation({ summary: 'Download the deployment report as Excel' })
  @ApiOkResponse({ description: 'XLSX file stream.' })
  async exportDeploymentReportExcel(
    @Query() query: GetDeploymentReportQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return sendFile(response, await this.deploymentReportService.exportDeploymentReportExcel(organizationId, userId, query));
  }
}

function sendFile(response: Response, file: DeploymentReportFile): StreamableFile {
  response.setHeader('Content-Type', file.mimeType);
  response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  response.setHeader('Content-Length', file.buffer.length);
  return new StreamableFile(file.buffer);
}
