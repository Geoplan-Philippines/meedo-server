import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';

import { PaginatedResponse } from 'src/common/responses/paginated-api.response';
import { TicketCommentsService, CommentThreadItem } from './ticket-comments.service';
import { TicketActivityService } from '../activity/ticket-activity.service';
import { CreateTicketCommentDTO } from './dto/create-ticket-comment.dto';
import { UpdateTicketCommentDTO } from './dto/update-ticket-comment.dto';
import { ActivityFeedItem, CommentWithAuthor } from '../constants/ticket.constants';
import { MentionCandidate, TicketMentionsService } from '../mentions/ticket-mentions.service';
import { GetMentionCandidatesQueryDTO } from '../mentions/dto/get-mention-candidates-query.dto';
import { PaginationQueryDTO } from '../../../common/dto/pagination-query.dto';
import { CurrentOrganizationId } from '../../../common/decorators/current-organization-id.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';

@Controller('tickets')
export class TicketCommentsController {
  constructor(
    private readonly ticketCommentsService: TicketCommentsService,
    private readonly ticketActivityService: TicketActivityService,
    private readonly ticketMentionsService: TicketMentionsService,
  ) {}

  /** The @ list for a comment on this ticket: members who can open it, filtered by name or email. */
  @AllowAnonymous()
  @Get(':ticketId/mention-candidates')
  async getMentionCandidates(
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Query() query: GetMentionCandidatesQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<MentionCandidate[]> {
    return this.ticketMentionsService.candidates(ticketId, organizationId, userId, query);
  }

  @AllowAnonymous()
  @Get(':ticketId/comments')
  async getComments(
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Query() query: PaginationQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<PaginatedResponse<CommentThreadItem>> {
    return this.ticketCommentsService.getComments(ticketId, organizationId, userId, query);
  }

  @Post(':ticketId/comments')
  async addComment(
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Body() body: CreateTicketCommentDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<CommentThreadItem> {
    return this.ticketCommentsService.addComment(ticketId, organizationId, userId, body);
  }

  @Patch(':ticketId/comments/:commentId')
  async updateComment(
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() body: UpdateTicketCommentDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<CommentWithAuthor> {
    return this.ticketCommentsService.updateComment(commentId, ticketId, organizationId, userId, body);
  }

  @Delete(':ticketId/comments/:commentId')
  @HttpCode(204)
  async deleteComment(
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<void> {
    return this.ticketCommentsService.deleteComment(commentId, ticketId, organizationId, userId);
  }

  @AllowAnonymous()
  @Get(':ticketId/activity')
  async getActivity(
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Query() query: PaginationQueryDTO,
    @CurrentOrganizationId() organizationId: string,
    @CurrentUser('id') userId: string,
  ): Promise<PaginatedResponse<ActivityFeedItem>> {
    return this.ticketActivityService.getActivity(ticketId, organizationId, query, userId);
  }
}
