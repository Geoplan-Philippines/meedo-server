import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiForbiddenResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRoles } from '@thallesp/nestjs-better-auth';

import { CurrentOrganizationId } from '../../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { ClientIntakeLinksService, type ClientIntakeLinkView } from './client-intake-links.service';
import { CreateClientIntakeLinkDTO } from './dto/create-client-intake-link.dto';
import { GetClientIntakeLinksQueryDTO } from './dto/get-client-intake-links-query.dto';
import { UpdateClientIntakeLinkDTO } from './dto/update-client-intake-link.dto';

@ApiTags('Client intake links')
@ApiForbiddenResponse({ description: 'Caller is not an owner or admin of the active organization' })
@OrgRoles(['owner', 'admin'])
@Controller('clients/:clientId/intake-links')
export class ClientIntakeLinksController {
  constructor(private readonly intakeLinks: ClientIntakeLinksService) {}

  @Get()
  @ApiOperation({ summary: 'List a client\'s public support links, newest first' })
  async getClientIntakeLinks(
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query() query: GetClientIntakeLinksQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<ClientIntakeLinkView[]> {
    return this.intakeLinks.getClientIntakeLinks(clientId, query, organizationId, userId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a public support link for a client' })
  async createClientIntakeLink(
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Body() body: CreateClientIntakeLinkDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<ClientIntakeLinkView> {
    return this.intakeLinks.createClientIntakeLink(clientId, body, organizationId, userId);
  }

  @Patch(':linkId')
  @ApiOperation({ summary: 'Edit, enable or disable a support link' })
  async updateClientIntakeLink(
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('linkId', ParseUUIDPipe) linkId: string,
    @Body() body: UpdateClientIntakeLinkDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<ClientIntakeLinkView> {
    return this.intakeLinks.updateClientIntakeLink(clientId, linkId, body, organizationId, userId);
  }

  @Post(':linkId/rotate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Replace the link\'s token. The old URL stops working at once.' })
  async rotateClientIntakeLink(
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('linkId', ParseUUIDPipe) linkId: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<ClientIntakeLinkView> {
    return this.intakeLinks.rotateClientIntakeLink(clientId, linkId, organizationId, userId);
  }

  @Delete(':linkId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a support link. Tickets filed through it are kept.' })
  async deleteClientIntakeLink(
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Param('linkId', ParseUUIDPipe) linkId: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<void> {
    return this.intakeLinks.deleteClientIntakeLink(clientId, linkId, organizationId, userId);
  }
}
