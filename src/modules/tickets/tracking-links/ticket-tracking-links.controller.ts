import { Controller, Delete, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentOrganizationId } from '../../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { MailResult } from '../../../core/mail/mail.service';
import { TicketTrackingLinksService, type TicketTrackingLink } from './ticket-tracking-links.service';

@ApiTags('Ticket tracking links')
@Controller('tickets/:id/tracking-link')
export class TicketTrackingLinksController {
  constructor(private readonly trackingLinks: TicketTrackingLinksService) {}

  @Post('rotate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Issue a new client tracking link, also after a revoke' })
  async rotateTrackingLink(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<TicketTrackingLink> {
    return this.trackingLinks.rotateTrackingLink(id, organizationId, userId);
  }

  @Delete()
  @ApiOperation({ summary: 'Revoke the client tracking link' })
  async revokeTrackingLink(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<TicketTrackingLink> {
    return this.trackingLinks.revokeTrackingLink(id, organizationId, userId);
  }

  @Post('resend')
  @HttpCode(200)
  @ApiOperation({ summary: 'Email the tracking link to the requester again' })
  async resendTrackingLink(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<MailResult> {
    return this.trackingLinks.resendTrackingLink(id, organizationId, userId);
  }
}
