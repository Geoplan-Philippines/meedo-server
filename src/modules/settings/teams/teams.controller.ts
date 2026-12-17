import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';

import { CurrentOrganizationId } from '../../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { ApiPaginatedResponse } from '../../../common/decorators/api-paginated-response.decorator';
import { PaginatedResponse } from '../../../common/responses/paginated-api.response';
import { AddTeamMemberDTO } from './dto/add-team-member.dto';
import { GetTeamsQueryDTO } from './dto/get-teams-query.dto';
import { TeamListRowDTO } from './dto/team-response.dto';
import { UpdateTeamMemberDTO } from './dto/update-team-member.dto';
import { UpdateTeamDTO } from './dto/update-team.dto';
import { UpdateTeamHierarchyDTO } from './dto/update-team-hierarchy.dto';
import { TeamsService, type TeamListRow } from './teams.service';

@Controller('settings/teams')
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  @Get()
  @ApiOperation({ summary: 'List teams', description: 'Paginated teams with member counts. Search matches the name; mine=true keeps the caller\'s teams.' })
  @ApiPaginatedResponse(TeamListRowDTO)
  async listTeams(
    @Query() query: GetTeamsQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<PaginatedResponse<TeamListRow>> {
    return this.teamsService.listTeams(query, organizationId, userId);
  }

  // Declared before `:teamId` so "hierarchy" is never read as a team id.
  @Patch('hierarchy')
  @ApiOperation({ summary: 'Move teams in the org chart', description: 'Sets which team each listed team reports to. All moves are saved together or not at all.' })
  async updateHierarchy(
    @Body() body: UpdateTeamHierarchyDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ): Promise<{ updated: number }> {
    return this.teamsService.updateHierarchy(body.changes, organizationId, actorUserId);
  }

  @Patch(':teamId')
  @ApiOperation({ summary: 'Update a team', description: 'Update team name, hierarchy parent, description, welcome message, or sort order.' })
  async updateTeam(
    @Param('teamId') teamId: string,
    @Body() body: UpdateTeamDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ): Promise<TeamListRow> {
    return this.teamsService.updateTeam(teamId, body, organizationId, actorUserId);
  }

  @AllowAnonymous()
  @Get(':teamId/members')
  async listTeamMembers(
    @Param('teamId') teamId: string,
    @CurrentOrganizationId() organizationId: string,
  ) {
    return this.teamsService.listTeamMembers(teamId, organizationId);
  }

  @AllowAnonymous()
  @Post(':teamId/members')
  async addTeamMember(
    @Param('teamId') teamId: string,
    @Body() body: AddTeamMemberDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.teamsService.addTeamMember(teamId, body.userId, organizationId, actorUserId);
  }

  @Patch(':teamId/members/:userId')
  @ApiOperation({ summary: 'Update a team member', description: 'Toggle department lead status for a team member.' })
  async updateTeamMember(
    @Param('teamId') teamId: string,
    @Param('userId') userId: string,
    @Body() body: UpdateTeamMemberDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.teamsService.updateTeamMember(teamId, userId, body, organizationId, actorUserId);
  }

  @AllowAnonymous()
  @Delete(':teamId/members/:userId')
  async removeTeamMember(
    @Param('teamId') teamId: string,
    @Param('userId') userId: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') actorUserId: string,
  ) {
    return this.teamsService.removeTeamMember(teamId, userId, organizationId, actorUserId);
  }
}
