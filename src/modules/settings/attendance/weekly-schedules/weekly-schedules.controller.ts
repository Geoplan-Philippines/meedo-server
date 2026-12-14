import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { GetWeeklySchedulesQueryDTO } from './dto/get-weekly-schedules-query.dto';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';

import { CurrentOrganizationId } from '../../../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../../../common/decorators/current-user.decorator';
import { CreateWeeklyScheduleDTO } from './dto/create-weekly-schedule.dto';
import { SetScheduleDaysDTO } from './dto/set-schedule-days.dto';
import { UpdateWeeklyScheduleDTO } from './dto/update-weekly-schedule.dto';
import { WeeklySchedulesService } from './weekly-schedules.service';

@Controller('settings/attendance/weekly-schedules')
export class WeeklySchedulesController {
  constructor(private readonly weeklySchedulesService: WeeklySchedulesService) {}

  @AllowAnonymous()
  @Get()
  getSchedules(@Query() query: GetWeeklySchedulesQueryDTO, @CurrentOrganizationId() organizationId: string) {
    return this.weeklySchedulesService.getSchedules(query, organizationId);
  }

  @AllowAnonymous()
  @Get(':id')
  getSchedule(@Param('id') id: string, @CurrentOrganizationId() organizationId: string) {
    return this.weeklySchedulesService.getSchedule(id, organizationId);
  }

  @AllowAnonymous()
  @Post()
  createSchedule(
    @Body() body: CreateWeeklyScheduleDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.weeklySchedulesService.createSchedule(body, organizationId, actorUserId);
  }

  @AllowAnonymous()
  @Patch(':id')
  updateSchedule(
    @Param('id') id: string,
    @Body() body: UpdateWeeklyScheduleDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.weeklySchedulesService.updateSchedule(id, body, organizationId, actorUserId);
  }

  @AllowAnonymous()
  @Put(':id/days')
  setDays(
    @Param('id') id: string,
    @Body() body: SetScheduleDaysDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.weeklySchedulesService.setDays(id, body, organizationId, actorUserId);
  }

  @AllowAnonymous()
  @Patch(':id/default')
  setDefault(
    @Param('id') id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.weeklySchedulesService.setDefault(id, organizationId, actorUserId);
  }

  @AllowAnonymous()
  @Delete(':id')
  deleteSchedule(
    @Param('id') id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.weeklySchedulesService.deleteSchedule(id, organizationId, actorUserId);
  }
}
