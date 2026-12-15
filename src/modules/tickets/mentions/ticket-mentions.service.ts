import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../../core/database/prisma.service';
import { containsInsensitive, termSearchWhere } from '../../../common/utils/pagination.util';
import { TICKET_COMMENT_MAX_LENGTH, TICKET_USER_SELECT } from '../constants/ticket.constants';
import { TicketDepartmentAccessService, TicketDepartmentScope, TicketViewerContext } from '../access/ticket-department-access.service';
import { GetMentionCandidatesQueryDTO } from './dto/get-mention-candidates-query.dto';
import {
  MAX_MENTIONS_PER_COMMENT,
  extractMentionUserIds,
  relabelMentions,
  sameIdSet,
} from './comment-mentions';

type MentionClient = Pick<Prisma.TransactionClient, 'member' | 'tickets'>;

/** One person in the @ list. */
export interface MentionCandidate {
  memberId: string;
  userId: string;
  name: string | null;
  email: string;
  image: string | null;
}

/** A comment body whose mentions passed validation. */
export interface ResolvedMentions {
  /** The body with each mention label refreshed to the person's current name. */
  body: string;
  /** Everyone mentioned, in order of first appearance. */
  userIds: string[];
  /** The mentioned people who can open the ticket, and so may be notified. */
  viewerIds: string[];
}

@Injectable()
export class TicketMentionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TicketDepartmentAccessService,
  ) {}

  /** Members who can open the ticket, for the @ list. Only people who can see a ticket can be mentioned on it. */
  async candidates(
    ticketId: string,
    organizationId: string,
    userId: string | undefined,
    query: GetMentionCandidatesQueryDTO,
  ): Promise<MentionCandidate[]> {
    const scope = await this.access.resolve(organizationId, userId);
    const ticket = await this.findTicket(scope, ticketId, this.prisma);
    const members = await this.prisma.member.findMany({
      where: {
        AND: [
          this.access.viewerWhere(ticket),
          termSearchWhere<Prisma.MemberWhereInput>(query.search, (term) => [
            { user: { name: containsInsensitive(term) } },
            { user: { email: containsInsensitive(term) } },
          ]),
        ],
      },
      select: { id: true, userId: true, user: { select: TICKET_USER_SELECT } },
      orderBy: [{ user: { name: { sort: 'asc', nulls: 'last' } } }, { id: 'asc' }],
      take: query.limit,
    });
    return members.map((member) => ({
      memberId: member.id,
      userId: member.userId,
      name: member.user.name,
      email: member.user.email,
      image: member.user.image,
    }));
  }

  /**
   * Checks the mentions in a comment body and refreshes their labels.
   *
   * `declared` is the client's `mentionUserIds`; when sent, it must name exactly
   * the people mentioned in the body. Every mentioned person must be a member of
   * the organization who can open the ticket. `kept` holds people the comment
   * already mentioned before an edit: they stay valid even if they have since
   * left or lost access, so editing an old comment never fails on them.
   */
  async resolve(
    client: MentionClient,
    scope: TicketDepartmentScope,
    ticketId: string,
    body: string,
    declared: readonly string[] | undefined,
    kept: ReadonlySet<string> = new Set(),
  ): Promise<ResolvedMentions> {
    const userIds = extractMentionUserIds(body);
    if (declared !== undefined && !sameIdSet(declared, userIds)) {
      throw new BadRequestException('The mentions don\'t match the comment text. Pick each person from the @ list again.');
    }
    if (userIds.length > MAX_MENTIONS_PER_COMMENT) {
      throw new BadRequestException(`Mention at most ${MAX_MENTIONS_PER_COMMENT} people in one comment.`);
    }
    if (!userIds.length) return { body, userIds, viewerIds: [] };

    const ticket = await this.findTicket(scope, ticketId, client);
    const [members, viewers] = await Promise.all([
      client.member.findMany({
        where: { organizationId: scope.organizationId, userId: { in: userIds } },
        select: { userId: true, user: { select: { name: true, email: true } } },
      }),
      client.member.findMany({
        where: { AND: [this.access.viewerWhere(ticket), { userId: { in: userIds } }] },
        select: { userId: true },
      }),
    ]);
    const names = new Map(members.map((member) => [member.userId, member.user.name || member.user.email]));
    const viewerIds = new Set(viewers.map((viewer) => viewer.userId));

    const outsiders = userIds.filter((id) => !names.has(id) && !kept.has(id));
    if (outsiders.length) {
      throw new BadRequestException(
        `${outsiders.length === 1 ? 'One mentioned person isn\'t' : `${outsiders.length} mentioned people aren't`} in this organization. Remove the mention, or pick someone from the @ list.`,
      );
    }
    const blocked = userIds.filter((id) => names.has(id) && !viewerIds.has(id) && !kept.has(id));
    if (blocked.length) {
      throw new BadRequestException(
        `${blocked.map((id) => names.get(id)).join(', ')} can't open this ticket, so ${blocked.length === 1 ? 'they' : 'those people'} can't be mentioned. Assign them, or add them to the ticket's team first.`,
      );
    }

    const relabeled = relabelMentions(body, names);
    if (relabeled.length > TICKET_COMMENT_MAX_LENGTH) {
      throw new BadRequestException(
        `With full names, this comment is ${relabeled.length} characters. Shorten it to ${TICKET_COMMENT_MAX_LENGTH} or fewer.`,
      );
    }
    return { body: relabeled, userIds, viewerIds: userIds.filter((id) => viewerIds.has(id)) };
  }

  private async findTicket(scope: TicketDepartmentScope, ticketId: string, client: MentionClient): Promise<TicketViewerContext> {
    const ticket = await client.tickets.findFirst({
      where: this.access.where(scope, { id: ticketId }),
      select: { id: true, organizationId: true, createdById: true, teamId: true },
    });
    if (!ticket) throw new NotFoundException('Ticket not found in this organization.');
    return ticket;
  }
}
