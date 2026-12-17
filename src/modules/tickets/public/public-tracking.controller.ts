import { Body, Controller, Get, Header, HttpCode, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';

import type { TicketAttachmentResult } from '../attachments/ticket-attachment';
import { ReopenTrackedTicketDTO } from './dto/reopen-tracked-ticket.dto';
import { ReplyToTrackedTicketDTO } from './dto/reply-to-tracked-ticket.dto';
import { PUBLIC_READ_LIMIT, PUBLIC_REPLY_LIMIT, PUBLIC_SUBMIT_LIMIT, PUBLIC_UPLOAD_LIMIT } from './public-rate-limits';
import { PublicTrackingService, type PublicTicketComment, type PublicTrackedTicket } from './public-tracking.service';
import { PublicFileInterceptor, publicFilePipe } from './public-upload';

@ApiTags('Public tracking')
@AllowAnonymous()
@Controller('public/track/:token')
export class PublicTrackingController {
  constructor(private readonly publicTracking: PublicTrackingService) {}

  @Get()
  @Throttle(PUBLIC_READ_LIMIT)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'The client\'s view of their ticket, with public replies only' })
  async getTrackedTicket(@Param('token') token: string): Promise<PublicTrackedTicket> {
    return this.publicTracking.getTrackedTicket(token);
  }

  @Post('attachments')
  @Throttle(PUBLIC_UPLOAD_LIMIT)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload one file (field "file", up to 10 MB) to send with a reply' })
  @UseInterceptors(PublicFileInterceptor())
  async uploadTrackingAttachment(
    @Param('token') token: string,
    @UploadedFile(publicFilePipe()) file: Express.Multer.File,
  ): Promise<TicketAttachmentResult> {
    return this.publicTracking.uploadTrackingAttachment(token, file);
  }

  @Post('replies')
  @Throttle(PUBLIC_REPLY_LIMIT)
  @ApiOperation({ summary: 'Reply as the client, while the ticket is open' })
  async replyToTrackedTicket(
    @Param('token') token: string,
    @Body() body: ReplyToTrackedTicketDTO,
  ): Promise<PublicTicketComment> {
    return this.publicTracking.replyToTrackedTicket(token, body);
  }

  @Post('reopen')
  @HttpCode(200)
  @Throttle(PUBLIC_SUBMIT_LIMIT)
  @ApiOperation({ summary: 'Reopen a resolved ticket within 14 days' })
  async reopenTrackedTicket(
    @Param('token') token: string,
    @Body() body: ReopenTrackedTicketDTO,
  ): Promise<PublicTrackedTicket> {
    return this.publicTracking.reopenTrackedTicket(token, body);
  }
}
