import { Body, Controller, ForbiddenException, Req, UseGuards, Get, Header, MessageEvent, Param, ParseUUIDPipe, Post, Put, Query, Sse } from '@nestjs/common';
import { AllowAnonymous, OptionalAuth } from '@thallesp/nestjs-better-auth';
import { Observable } from 'rxjs';
import { AttendanceUpdatesGuard } from './attendance-updates.guard';
import type { AttendanceUpdatesRequest } from './attendance-updates.guard';
import { BiometricKeyGuard } from './biometrics/biometric-key.guard';

import { PaginatedResponse } from 'src/common/responses/paginated-api.response';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentOrganizationId } from '../../common/decorators/current-organization-id.decorator';
import { AttendanceService } from './attendance.service';
import { BiometricDirectoryService } from './biometrics/biometric-directory.service';
import { CreateAttendanceEventDTO } from './dto/create-attendance-event.dto';
import { GetActiveDeploymentsQueryDTO } from './dto/get-active-deployments-query.dto';
import { GetAttendanceHistoryQueryDTO } from './dto/get-attendance-history-query.dto';
import { GetRosterQueryDTO } from './dto/get-roster-query.dto';
import {
  IngestBiometricEventDTO,
  IngestBiometricEventsDTO,
} from './dto/ingest-biometric-event.dto';
import { SyncBiometricUsersDTO } from './dto/sync-biometric-users.dto';
import { AttendanceUpdatesService } from './attendance-updates.service';
import {
  AttendanceEventRecord,
  DailyAttendanceSummary,
  EnrichedAttendanceRecord,
  RosterResult,
  WorkingFor,
} from './constants/attendance.constants';
import { BiometricIngestResult } from './biometrics/biometrics.constants';

@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly biometricDirectory: BiometricDirectoryService,
    private readonly attendanceUpdates: AttendanceUpdatesService,
  ) {}

  /** Manager-only: list Hikvision device users last pushed by the on-premise sync agent. */
  @Get('biometrics/users')
  async getBiometricDeviceUsers(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') callerId: string,
  ) {
    await this.attendanceService.assertOrgManager(callerId, organizationId);
    return this.biometricDirectory.listDeviceUsers();
  }

  /** Machine-to-machine full snapshot receiver for Hikvision device users. Needs x-biometric-key. */
  @AllowAnonymous()
  @UseGuards(BiometricKeyGuard)
  @Put('biometrics/users')
  async syncBiometricDeviceUsers(@Body() body: SyncBiometricUsersDTO) {
    return this.biometricDirectory.replaceDirectory(
      body.users.map((user) => ({
        employeeNo: user.employeeNo,
        name: user.name ?? '',
        userType: user.userType || 'normal',
        enabled: user.enabled ?? true,
      })),
    );
  }
  
  @Post('events')
  async recordAttendanceEvent(
    @Body() body: CreateAttendanceEventDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') employeeId: string,
  ): Promise<AttendanceEventRecord> {
    return this.attendanceService.recordAttendanceEvent(organizationId, employeeId, body);
  }

  /**
   * Deployments the caller is on for a day (today by default), offered as
   * "Working for" at clock-in and in corrections. Owners and admins may name
   * another employee.
   */
  @Get('deployments/active')
  async getActiveDeployments(
    @Query() query: GetActiveDeploymentsQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') callerId: string,
  ): Promise<WorkingFor[]> {
    return this.attendanceService.getActiveDeployments(organizationId, callerId, query);
  }

  /** Machine-to-machine receiver used by the on-premise Hikvision sync agent. Needs x-biometric-key. */
  @AllowAnonymous()
  @UseGuards(BiometricKeyGuard)
  @Post('event')
  async ingestBiometricEvent(@Body() body: IngestBiometricEventDTO): Promise<{ ingested: number }> {
    const result = await this.attendanceService.ingestBiometricAccessDetailed([{
      externalId: body.externalId,
      biometricsId: body.biometricsId,
      timestamp: new Date(body.timestamp),
    }]);
    return { ingested: result.ingested };
  }

  /** Batch receiver used by the real-time on-premise agent. Needs x-biometric-key. */
  @AllowAnonymous()
  @UseGuards(BiometricKeyGuard)
  @Post('events/biometric/batch')
  async ingestBiometricEvents(
    @Body() body: IngestBiometricEventsDTO,
  ): Promise<Omit<BiometricIngestResult, 'affected'>> {
    const result = await this.attendanceService.ingestBiometricAccessDetailed(
      body.events.map((event) => ({
        externalId: event.externalId,
        biometricsId: event.biometricsId,
        timestamp: new Date(event.timestamp),
      })),
    );
    const { affected: _affected, ...response } = result;
    return response;
  }

  @Header('X-Accel-Buffering', 'no')
  // Resolve even a missing session here so all invalid scopes fail closed with 403.
  @OptionalAuth()
  @Sse('updates')
  @UseGuards(AttendanceUpdatesGuard)
  attendanceUpdateStream(@Req() request: AttendanceUpdatesRequest): Observable<MessageEvent> {
    if (!request.attendanceUpdateScope) throw new ForbiddenException('Sign in as a member of this organization.');
    return this.attendanceUpdates.stream(request.attendanceUpdateScope);
  }

  /** Device identifiers currently mapped to users; consumed by the on-premise sync agent. Needs x-biometric-key. */
  @AllowAnonymous()
  @UseGuards(BiometricKeyGuard)
  @Get('biometrics/ids')
  async getRegisteredBiometricIds(): Promise<{ biometricsIds: string[] }> {
    return { biometricsIds: await this.attendanceService.getRegisteredBiometricIds() };
  }

  @Get('events')
  async getMyAttendanceEvents(
    @Query() query: GetAttendanceHistoryQueryDTO,
    @CurrentUser('id') employeeId: string,
  ): Promise<PaginatedResponse<AttendanceEventRecord>> {
    return this.attendanceService.getMyAttendanceEvents(employeeId, query);
  }

  @Get('summary')
  async getMyDailyAttendance(
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') employeeId: string,
    @Query('date') date?: string,
  ): Promise<DailyAttendanceSummary> {
    return this.attendanceService.getDailyAttendance(organizationId, employeeId, date);
  }

  @Get('roster')
  async getOrganizationRoster(
    @Query() query: GetRosterQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') callerId: string,
  ): Promise<RosterResult> {
    return this.attendanceService.getOrganizationRoster(organizationId, callerId, query);
  }

  @Get('roster/:employeeId')
  async getEmployeeDayAttendance(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') callerId: string,
    @Query('date') date?: string,
  ): Promise<DailyAttendanceSummary> {
    return this.attendanceService.getEmployeeDayAttendance(organizationId, callerId, employeeId, date);
  }

  @Get('roster/:employeeId/history')
  async getEmployeeHistory(
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Query() query: GetAttendanceHistoryQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') callerId: string,
  ): Promise<PaginatedResponse<EnrichedAttendanceRecord>> {
    return this.attendanceService.getEmployeeHistory(organizationId, callerId, employeeId, query);
  }

  @Get()
  async getMyAttendanceHistory(
    @Query() query: GetAttendanceHistoryQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') employeeId: string,
  ): Promise<PaginatedResponse<EnrichedAttendanceRecord>> {
    return this.attendanceService.getMyAttendanceHistory(organizationId, employeeId, query);
  }
}
