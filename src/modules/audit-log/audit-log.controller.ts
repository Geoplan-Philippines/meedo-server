import { Controller, Get, Header, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Session } from '@thallesp/nestjs-better-auth';
import type { UserSession } from '@thallesp/nestjs-better-auth';

import { CurrentOrganizationId } from '../../common/decorators/current-organization-id.decorator';
import { AuditLogService } from './audit-log.service';
import { GetAuditLogsQueryDTO } from './dto/get-audit-logs-query.dto';

@ApiTags('Settings - Audit Log')
@Controller('audit-log')
export class AuditLogController {
  constructor(private readonly auditLogService: AuditLogService) {}

  @Get()
  @ApiOperation({ summary: 'List organization audit log entries. Admin/owner only.' })
  @ApiOkResponse({ description: 'Paginated audit log rows.' })
  list(
    @Query() query: GetAuditLogsQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @Session() session?: UserSession,
  ) {
    return this.auditLogService.list(organizationId, session?.user?.id, query);
  }

  @Get('export')
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOperation({ summary: 'Export audit log as XLSX (max 10,000 rows). Admin/owner only.' })
  async export(
    @Query() query: GetAuditLogsQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @Res({ passthrough: true }) response: Response,
    @Session() session?: UserSession,
  ) {
    const result = await this.auditLogService.export(organizationId, session?.user?.id, query);
    response.setHeader('Content-Type', result.mimeType);
    response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    response.setHeader('Content-Length', result.buffer.length);
    return new StreamableFile(result.buffer);
  }
}
