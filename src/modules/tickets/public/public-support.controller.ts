import { Body, Controller, Get, Header, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';

import type { TicketAttachmentResult } from '../attachments/ticket-attachment';
import { SubmitSupportTicketDTO } from './dto/submit-support-ticket.dto';
import { PUBLIC_READ_LIMIT, PUBLIC_SUBMIT_LIMIT, PUBLIC_UPLOAD_LIMIT } from './public-rate-limits';
import { PublicSupportService, type PublicSupportPage, type SubmittedSupportTicket } from './public-support.service';
import { PublicFileInterceptor, publicFilePipe } from './public-upload';

@ApiTags('Public support')
@AllowAnonymous()
@Controller('public/support/:token')
export class PublicSupportController {
  constructor(private readonly publicSupport: PublicSupportService) {}

  @Get()
  @Throttle(PUBLIC_READ_LIMIT)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'What the client support page needs to show its form' })
  async getSupportPage(@Param('token') token: string): Promise<PublicSupportPage> {
    return this.publicSupport.getSupportPage(token);
  }

  @Post('attachments')
  @Throttle(PUBLIC_UPLOAD_LIMIT)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload one file (field "file", up to 10 MB) to send with a request' })
  @UseInterceptors(PublicFileInterceptor())
  async uploadSupportAttachment(
    @Param('token') token: string,
    @UploadedFile(publicFilePipe()) file: Express.Multer.File,
  ): Promise<TicketAttachmentResult> {
    return this.publicSupport.uploadSupportAttachment(token, file);
  }

  @Post('tickets')
  @Throttle(PUBLIC_SUBMIT_LIMIT)
  @ApiOperation({ summary: 'File a client ticket and get its tracking link' })
  async submitSupportTicket(
    @Param('token') token: string,
    @Body() body: SubmitSupportTicketDTO,
  ): Promise<SubmittedSupportTicket> {
    return this.publicSupport.submitSupportTicket(token, body);
  }
}
