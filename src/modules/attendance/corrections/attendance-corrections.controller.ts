import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentOrganizationId } from '../../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { PaginatedResponse } from '../../../common/responses/paginated-api.response';
import { AttendanceCorrectionView, AttendanceCorrectionsService } from './attendance-corrections.service';
import { CreateAdminCorrectionDTO } from './dto/create-admin-correction.dto';
import { GetAttendanceCorrectionsQueryDTO } from './dto/get-attendance-corrections-query.dto';
import { RejectAttendanceCorrectionDTO } from './dto/reject-attendance-correction.dto';
import { RequestAttendanceCorrectionDTO } from './dto/request-attendance-correction.dto';

@ApiTags('Attendance - Corrections')
@Controller('attendance')
export class AttendanceCorrectionsController {
  constructor(private readonly correctionsService: AttendanceCorrectionsService) {}

  @Get('corrections')
  @ApiOperation({ summary: 'Corrections: your own, or every employee\'s for owners and admins' })
  async getAttendanceCorrections(
    @Query() query: GetAttendanceCorrectionsQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<PaginatedResponse<AttendanceCorrectionView>> {
    return this.correctionsService.getAttendanceCorrections(organizationId, userId, query);
  }

  @Post('corrections')
  @ApiOperation({ summary: 'Ask an admin to add a missed punch or change a day\'s "Working for"' })
  async requestAttendanceCorrection(
    @Body() body: RequestAttendanceCorrectionDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<AttendanceCorrectionView> {
    return this.correctionsService.requestAttendanceCorrection(organizationId, userId, body);
  }

  @Post('corrections/:id/approve')
  @ApiOperation({ summary: 'Approve and apply a pending correction (owners and admins)' })
  async approveAttendanceCorrection(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<AttendanceCorrectionView> {
    return this.correctionsService.approveAttendanceCorrection(organizationId, userId, id);
  }

  @Post('corrections/:id/reject')
  @ApiOperation({ summary: 'Reject a pending correction with a note (owners and admins)' })
  async rejectAttendanceCorrection(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectAttendanceCorrectionDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<AttendanceCorrectionView> {
    return this.correctionsService.rejectAttendanceCorrection(organizationId, userId, id, body.note);
  }

  @Post('corrections/:id/cancel')
  @ApiOperation({ summary: 'Withdraw your own pending correction' })
  async cancelAttendanceCorrection(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<AttendanceCorrectionView> {
    return this.correctionsService.cancelAttendanceCorrection(organizationId, userId, id);
  }

  @Post('admin-corrections')
  @ApiOperation({ summary: 'Add a punch, void a punch, or change "Working for" now (owners and admins)' })
  async createAdminCorrection(
    @Body() body: CreateAdminCorrectionDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<AttendanceCorrectionView> {
    return this.correctionsService.createAdminCorrection(organizationId, userId, body);
  }
}
